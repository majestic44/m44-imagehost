<?php
declare(strict_types=1);

final class HttpError extends RuntimeException {}
function reject(int $status, string $message): never { throw new HttpError($message, $status); }
function now(): int { return (int) floor(microtime(true) * 1000); }
function uuid(): string {
    $data = random_bytes(16);
    $data[6] = chr((ord($data[6]) & 15) | 64);
    $data[8] = chr((ord($data[8]) & 63) | 128);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
}
function connection(array $config): PDO {
    $host = field($config['host'] ?? null, 253, true);
    $name = field($config['database'] ?? null, 64, true);
    if (!preg_match('/^[A-Za-z0-9.-]+$/D', $host) || !preg_match('/^[A-Za-z0-9_-]+$/D', $name)) {
        reject(422, 'Enter a database hostname and database name.');
    }
    $port = integer($config['port'] ?? 3306, 1, 65535);
    return new PDO("mysql:host=$host;port=$port;dbname=$name;charset=utf8mb4",
        field($config['username'] ?? null, 128, true), field($config['password'] ?? null, 512),
        [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES=>false, PDO::ATTR_TIMEOUT=>5]);
}
function sql(string $statement, mixed ...$args): PDOStatement {
    global $db;
    $query = $db->prepare($statement);
    $query->execute($args);
    return $query;
}
function row(string $statement, mixed ...$args): ?array {
    return sql($statement,...$args)->fetch(PDO::FETCH_ASSOC) ?: null;
}
function rows(string $statement, mixed ...$args): array {
    return sql($statement,...$args)->fetchAll(PDO::FETCH_ASSOC);
}
function atomic(callable $operation): mixed {
    global $db;
    $db->beginTransaction();
    try { $value=$operation(); $db->commit(); return $value; }
    catch (Throwable $error) { $db->rollBack(); throw $error; }
}
function field(mixed $value, int $max, bool $required = false): string {
    if (!is_string($value) || strlen($value)>$max || ($required && trim($value)==='')) reject(422,'Invalid text field.');
    return $value;
}
function integer(mixed $value, int $min, int $max): int {
    $number=filter_var($value,FILTER_VALIDATE_INT,['options'=>['min_range'=>$min,'max_range'=>$max]]);
    if ($number===false) reject(422,'Number outside the allowed range.');
    return $number;
}
function choice(mixed $value, array $allowed): string {
    if (!is_string($value) || !in_array($value,$allowed,true)) reject(422,'Invalid selection.');
    return $value;
}
function email(mixed $value): string {
    $address=strtolower(trim(field($value,254,true)));
    if (!filter_var($address,FILTER_VALIDATE_EMAIL)) reject(422,'Enter a valid email address.');
    return $address;
}
function passwordValue(mixed $value): string {
    $password=field($value,256,true);
    if (strlen($password)<12 || str_contains($password,"\0")) reject(422,'Use a password of at least 12 characters.');
    return $password;
}
function passwordDigest(string $password): string {
    return password_hash(hash('sha512',$password), PASSWORD_BCRYPT);
}
function passwordValid(string $password, ?string $hash): bool {
    $matches=password_verify(hash('sha512',$password),$hash ?? '$2y$12$td6yK28GG/i3lKxeD6eZOu.X4oJWFynUU8O8GdM/yGQ.X80JwfUqO');
    return $hash!==null && $matches;
}
function jsonBody(): array {
    $data=file_get_contents('php://input',false,null,0,16385);
    if ($data===false || strlen($data)>16384) reject(413,'Request body exceeds the limit.');
    try { $body=json_decode($data,true,32,JSON_THROW_ON_ERROR); }
    catch (JsonException) { reject(422,'Invalid request body.'); }
    if (!is_array($body)) reject(422,'Invalid request body.');
    return $body;
}
function formBody(): array {
    global $method;
    if ($method==='POST') return [$_POST,$_FILES];
    try { return request_parse_body(['post_max_size'=>'16M','upload_max_filesize'=>'4M','max_file_uploads'=>'3']); }
    catch (RequestParseBodyException) { reject(422,'Invalid or oversized multipart request.'); }
}
function respond(mixed $value=null, int $code=200): never {
    http_response_code($code);
    header('Cache-Control: no-store');
    header('Content-Type: application/json; charset=UTF-8');
    if ($code!==204) echo json_encode($value,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES);
    exit;
}
function redirectTo(string $path): never {
    global $base;
    header('Cache-Control: no-store');
    header('Location: '.$base.$path,true,302);
    exit;
}
function audit(string $action, ?string $actor, ?string $subject): void {
    sql('INSERT INTO security_events(created,actor,subject,action) VALUES(?,?,?,?)',now(),$actor,$subject,$action);
}
function throttled(string $bucket,int $limit=15): void {
    $key=hash('sha256',$bucket.'|'.($_SERVER['REMOTE_ADDR'] ?? ''));
    $stamp=now();
    $attempts=atomic(function() use($key,$stamp) {
        sql('INSERT INTO attempt_windows VALUES(?,?,0) ON DUPLICATE KEY UPDATE subject=subject',$key,$stamp+900000);
        $previous=row('SELECT expires,attempts FROM attempt_windows WHERE subject=? FOR UPDATE',$key);
        $count=$previous['expires']>$stamp ? $previous['attempts']+1 : 1;
        sql('UPDATE attempt_windows SET expires=?,attempts=? WHERE subject=?',
            $previous['expires']>$stamp ? $previous['expires'] : $stamp+900000,$count,$key);
        return $count;
    });
    if ($attempts>$limit) reject(429,'Too many attempts. Try again in 15 minutes.');
}
function user(): array {
    global $viewer;
    if (!$viewer) reject(401,'Sign in to continue.');
    return $viewer;
}
function admin(): array {
    $account=user();
    if ($account['role']!=='admin') reject(403,'Administrator access is required.');
    return $account;
}
function cookieOptions(int $expires): array {
    global $base,$allowHttp;
    return ['expires'=>$expires,'path'=>$base ?: '/','secure'=>!$allowHttp,'httponly'=>true,'samesite'=>'Lax'];
}
function signIn(array $account): void {
    global $sessionName,$sessionHash;
    $raw=bin2hex(random_bytes(32));
    atomic(function() use($account,$raw,$sessionHash) {
        $current=row('SELECT password,status FROM users WHERE id=? FOR UPDATE',$account['id']);
        if ($current['status']!=='active' || $current['password']!==$account['password']) reject(401,'Email or password is incorrect.');
        if ($sessionHash) sql('DELETE FROM sessions WHERE id=?',$sessionHash);
        sql('DELETE FROM sessions WHERE expires<=?',now());
        sql('INSERT INTO sessions VALUES(?,?,?,?,?)',hash('sha256',$raw),$account['id'],now()+604800000,bin2hex(random_bytes(16)),now());
        sql('UPDATE users SET last_active=? WHERE id=?',now(),$account['id']);
    });
    setcookie($sessionName,$raw,cookieOptions(time()+604800));
}
function registerUser(string $email,string $encoded,string $role='member',string $status='active',string $name=''): string {
    $id=uuid();
    if (row('SELECT id FROM users WHERE email=?',$email)) reject(409,'That email is already registered.');
    try {
        sql('INSERT INTO users(id,email,password,role,status,display_name,created) VALUES(?,?,?,?,?,?,?)',
            $id,$email,$encoded,$role,$status,$name,now());
    } catch (PDOException $error) {
        if ($error->getCode()==='23000') reject(409,'That email is already registered.');
        throw $error;
    }
    return $id;
}
function issueAccountCode(string $id): string {
    $code=bin2hex(random_bytes(32));
    sql('DELETE FROM account_tokens WHERE user_id=? OR expires<=?',$id,now());
    sql('INSERT INTO account_tokens VALUES(?,?,?)',hash('sha256',$code),$id,now()+3600000);
    return $code;
}
function lookupInvite(mixed $value): string {
    if (!is_string($value) || !preg_match('/^[a-f0-9]{64}$/D',$value)) reject(422,'Invalid code.');
    return hash('sha256',$value);
}
function savePrivate(string $path, string $bytes): void {
    $temp=dirname($path).'/.'.bin2hex(random_bytes(16)).'.tmp';
    $written=file_put_contents($temp,$bytes,LOCK_EX);
    try {
        if ($written!==strlen($bytes) || !chmod($temp,0600) || !rename($temp,$path)) throw new RuntimeException('Unable to write private storage.');
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}
