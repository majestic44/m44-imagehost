<?php
declare(strict_types=1);

const DISCORD_ISSUER='https://discord.com';
const DISCORD_ATTEMPT_MS=600000;

function discordId(mixed $id): bool { return is_string($id) && preg_match('/^[0-9]{17,20}$/D',$id)===1; }
function discordBase64(string $bytes): string { return rtrim(strtr(base64_encode($bytes),'+/','-_'),'='); }
function discordToken(): string { return discordBase64(random_bytes(32)); }
function discordSettings(): array {
    $stored=row("SELECT value FROM site_settings WHERE `key`='discord_options'");
    return $stored ? json_decode($stored['value'],true,16,JSON_THROW_ON_ERROR) : ['enabled'=>false,'clientId'=>''];
}
function discordConfig(?array $settings=null): array {
    global $base,$allowHttp,$installed;
    $settings ??= discordSettings();
    $url=brand($installed)['appUrl'];
    $parsed=parse_url($url);
    $callback=(!$allowHttp && ($parsed['scheme'] ?? '')==='https' && rtrim($parsed['path'] ?? '','/')===$base)
        ? rtrim($url,'/').'/auth/discord/callback' : '';
    $outbound=(bool) ini_get('allow_url_fopen') && in_array('https',stream_get_wrappers(),true);
    return $settings + ['callback'=>$callback,'available'=>$settings['enabled'] && $settings['clientId']!=='' && $callback!=='' && $outbound];
}
function discordCanonical(array $config): bool {
    if ($config['callback']==='') return false;
    $url=parse_url($config['callback']);
    $host=$url['host'].(isset($url['port']) && $url['port']!==443 ? ':'.$url['port'] : '');
    return strtolower($_SERVER['HTTP_HOST'] ?? '')===strtolower($host);
}
function discordConfigKey(array $config): string { return hash('sha256',$config['clientId']."\n".$config['callback']); }
function discordCookieName(): string {
    global $sessionName;
    return str_replace('imagehost_session_','imagehost_discord_',$sessionName);
}
function discordMigration(): void {
    global $db;
    if (row('SELECT 1 FROM schema_migrations WHERE version=2')) return;
    $db->exec('CREATE TABLE IF NOT EXISTS discord_accounts (
        discord_id VARCHAR(20) PRIMARY KEY, user_id CHAR(36) NOT NULL UNIQUE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    )');
    $db->exec('CREATE TABLE IF NOT EXISTS discord_attempts (
        state CHAR(64) PRIMARY KEY, browser CHAR(64) NOT NULL, verifier VARCHAR(43) NOT NULL,
        configuration CHAR(64) NOT NULL, session_id CHAR(64), expires BIGINT NOT NULL, INDEX(expires)
    )');
    sql('INSERT INTO schema_migrations VALUES(2,?) ON DUPLICATE KEY UPDATE version=version',now());
}
function discordLinked(string $id): bool {
    return row('SELECT 1 FROM schema_migrations WHERE version=2') && row('SELECT 1 FROM discord_accounts WHERE user_id=?',$id);
}
function discordByIdentity(string $id): ?array {
    return row('SELECT users.id,users.password,users.status FROM discord_accounts JOIN users ON users.id=discord_accounts.user_id
        WHERE discord_id=?',$id);
}
function discordStart(array $config,?string $session=null): string {
    $state=discordToken(); $verifier=discordToken(); $browser=discordToken(); $stamp=now();
    atomic(function() use($state,$verifier,$browser,$stamp,$config,$session) {
        row("SELECT value FROM site_settings WHERE `key`='discord_options' FOR UPDATE");
        $current=discordConfig();
        if (!$current['available'] || discordConfigKey($current)!==discordConfigKey($config)) {
            reject(409,'Discord settings changed. Start again.');
        }
        sql('DELETE FROM discord_attempts WHERE expires<=?',$stamp);
        if ((int)row('SELECT COUNT(*) AS total FROM discord_attempts')['total']>=5000) reject(429,'Too many Discord attempts.');
        sql('INSERT INTO discord_attempts VALUES(?,?,?,?,?,?)',hash('sha256',$state),hash('sha256',$browser),$verifier,
            discordConfigKey($config),$session,$stamp+DISCORD_ATTEMPT_MS);
    });
    setcookie(discordCookieName(),$browser,cookieOptions(time()+600));
    return DISCORD_ISSUER.'/oauth2/authorize?'.http_build_query([
        'client_id'=>$config['clientId'],'redirect_uri'=>$config['callback'],'response_type'=>'code',
        'scope'=>$session ? 'identify' : 'identify email','state'=>$state,'code_challenge_method'=>'S256',
        'code_challenge'=>discordBase64(hash('sha256',$verifier,true))
    ]);
}
function discordRequest(string $path,array $options): array {
    $context=stream_context_create(['http'=>$options+['timeout'=>8,'follow_location'=>0,'ignore_errors'=>true]]);
    $body=@file_get_contents(DISCORD_ISSUER.'/api/v10/'.$path,false,$context,0,65536);
    if ($body===false || !preg_match('~^HTTP/\S+ 200(?: |$)~',$http_response_header[0] ?? '')) {
        throw new RuntimeException('Discord request failed.');
    }
    return json_decode($body,true,32,JSON_THROW_ON_ERROR);
}
function discordProfile(array $config,string $code,string $verifier): array {
    $token=discordRequest('oauth2/token',[
        'method'=>'POST','header'=>'Content-Type: application/x-www-form-urlencoded',
        'content'=>http_build_query(['grant_type'=>'authorization_code','code'=>$code,'client_id'=>$config['clientId'],
            'redirect_uri'=>$config['callback'],'code_verifier'=>$verifier])
    ]);
    $access=$token['access_token'] ?? '';
    if (!is_string($access) || !preg_match('/^[\x21-\x7e]{1,2048}$/D',$access) ||
        strtolower($token['token_type'] ?? '')!=='bearer') throw new RuntimeException('Invalid Discord token.');
    $profile=discordRequest('users/@me',['header'=>'Authorization: Bearer '.$access]);
    if (!discordId($profile['id'] ?? null)) throw new RuntimeException('Invalid Discord identity.');
    return $profile;
}
function discordRoutes(string $path,string $method): void {
    global $viewer,$sessionHash;
    if ($path==='/api/auth/discord' && $method==='GET') {
        $config=discordConfig();
        respond(['enabled'=>$config['available'] && discordCanonical($config)]);
    }
    if ($path==='/api/admin/discord') {
        $operator=admin();
        if ($method==='GET') respond(discordConfig());
        if ($method==='PUT') {
            $data=jsonBody();
            $enabled=$data['enabled'] ?? null; $client=$data['clientId'] ?? null;
            if (!is_bool($enabled) || ($client!=='' && !discordId($client))) reject(422,'Enter a valid Discord Application ID.');
            $settings=['enabled'=>$enabled,'clientId'=>$client];
            $config=discordConfig($settings);
            if ($enabled && !$config['available']) reject(422,'Discord requires an Application ID, the public HTTPS application URL, and HTTPS stream support.');
            discordMigration();
            atomic(function() use($settings,$operator) {
                sql("INSERT INTO site_settings VALUES('discord_options',?) ON DUPLICATE KEY UPDATE value=VALUES(value)",
                    json_encode($settings,JSON_THROW_ON_ERROR));
                sql('DELETE FROM discord_attempts');
                audit('site.discord_options_changed',$operator['id'],null);
            });
            respond($config);
        }
    }
    if ($path==='/api/account/discord') {
        $account=user();
        $config=discordConfig();
        $linked=discordLinked($account['id']);
        $available=$config['available'] && discordCanonical($config);
        if ($method==='GET') respond(['enabled'=>$available,'linked'=>$linked]);
        if ($method==='POST' || $method==='DELETE') {
            throttled('discord_credential',10);
            $record=row("SELECT password FROM users WHERE id=? AND status='active'",$account['id']);
            if (!passwordValid(passwordValue(jsonBody()['password'] ?? null),$record['password'] ?? null)) {
                reject(401,'The current password is incorrect.');
            }
            if ($method==='POST') {
                if (!$available || $linked) reject(409,'Discord is unavailable or already connected.');
                respond(['url'=>discordStart($config,$sessionHash)]);
            }
            if ($linked) atomic(function() use($account) {
                sql('DELETE FROM discord_accounts WHERE user_id=?',$account['id']);
                audit('account.discord_disconnected',$account['id'],$account['id']);
            });
            respond(null,204);
        }
    }
    if ($method!=='GET' || !in_array($path,['/auth/discord/start','/auth/discord/callback'],true)) return;
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');
    $config=discordConfig();
    if ($path==='/auth/discord/start') {
        if ($viewer) redirectTo('/dashboard');
        if (!$config['available'] || !discordCanonical($config)) redirectTo('/login?discord=unavailable');
        throttled('discord_start',60);
        header('Location: '.discordStart($config),true,303);
        exit;
    }
    if (!$config['available'] || !discordCanonical($config)) redirectTo('/login?discord=unavailable');
    throttled('discord_callback',60);
    $state=$_GET['state'] ?? '';
    $browser=$_COOKIE[discordCookieName()] ?? '';
    foreach ([$state,$browser] as $value) {
        if (!is_string($value) || !preg_match('/^[A-Za-z0-9_-]{43}$/D',$value)) redirectTo('/login?discord=expired');
    }
    $attempt=atomic(function() use($state,$browser) {
        $stored=row('SELECT * FROM discord_attempts WHERE state=? AND browser=? AND expires>? FOR UPDATE',
            hash('sha256',$state),hash('sha256',$browser),now());
        if ($stored) sql('DELETE FROM discord_attempts WHERE state=?',$stored['state']);
        return $stored;
    });
    if (!$attempt) redirectTo('/login?discord=expired');
    setcookie(discordCookieName(),'',cookieOptions(time()-3600));
    $destination=$attempt['session_id'] ? '/account' : '/login';
    $fail=fn(string $reason)=>redirectTo($destination.'?discord='.$reason);
    if ($attempt['configuration']!==discordConfigKey($config)) $fail('unavailable');
    if ($attempt['session_id']!==($viewer ? $sessionHash : null)) $fail('expired');
    if (($_GET['error'] ?? null)==='access_denied') $fail('cancelled');
    $code=$_GET['code'] ?? '';
    if (($_GET['iss'] ?? '')!==DISCORD_ISSUER || !is_string($code) || $code==='' || strlen($code)>2048) $fail('invalid');
    try { $profile=discordProfile($config,$code,$attempt['verifier']); }
    catch (Throwable) { $fail('provider'); }

    $address=$profile['email'] ?? '';
    $newAccount=null;
    if (!$viewer && !discordByIdentity($profile['id']) && siteOptions()['registration'] &&
        ($profile['verified'] ?? null)===true && is_string($address)) {
        try { $newAccount=['email'=>email($address),'password'=>passwordDigest(discordToken())]; }
        catch (HttpError) { /* A verified, usable address is required for new accounts. */ }
    }
    try {
        $result=atomic(function() use($config,$profile,$newAccount,$viewer,$sessionHash) {
            row("SELECT value FROM site_settings WHERE `key`='discord_options' FOR UPDATE");
            $current=discordConfig();
            if (!$current['available'] || discordConfigKey($current)!==discordConfigKey($config)) return ['error'=>'unavailable'];
            $existing=discordByIdentity($profile['id']);
            if ($viewer) {
                if (!row("SELECT 1 FROM sessions JOIN users ON users.id=sessions.user_id
                    WHERE sessions.id=? AND user_id=? AND expires>? AND users.status='active' FOR UPDATE",
                    $sessionHash,$viewer['id'],now())) return ['error'=>'expired'];
                if ($existing || discordLinked($viewer['id'])) return ['error'=>'linked'];
                sql('INSERT INTO discord_accounts VALUES(?,?)',$profile['id'],$viewer['id']);
                audit('account.discord_connected',$viewer['id'],$viewer['id']);
                return ['linked'=>true];
            }
            if ($existing) return $existing['status']==='active' ? ['user'=>$existing] : ['error'=>'inactive'];
            if (!siteOptions()['registration']) return ['error'=>'closed'];
            if (!$newAccount) return ['error'=>'email'];
            $name=is_string($profile['global_name'] ?? null) && preg_match('/^.{1,80}$/us',$profile['global_name'])
                ? trim($profile['global_name']) : '';
            $id=registerUser($newAccount['email'],$newAccount['password'],'member','active',$name);
            sql('INSERT INTO discord_accounts VALUES(?,?)',$profile['id'],$id);
            audit('account.discord_registered',$id,$id);
            return ['user'=>['id'=>$id,'password'=>$newAccount['password']]];
        });
    } catch (HttpError $error) {
        if ($error->getCode()===409) $fail('existing');
        throw $error;
    }
    if (isset($result['error'])) $fail($result['error']);
    if (isset($result['linked'])) redirectTo('/account?discord=connected');
    signIn($result['user']);
    redirectTo('/dashboard');
}
