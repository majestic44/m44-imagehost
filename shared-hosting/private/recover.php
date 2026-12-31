<?php
declare(strict_types=1);

if (PHP_SAPI!=='cli') { http_response_code(404); exit; }
require __DIR__.'/core.php';
$password=rtrim(stream_get_contents(STDIN,1024),"\r\n");
try {
    $address=email($argv[1] ?? null);
    $encoded=passwordDigest(passwordValue($password));
    $db=connection(json_decode(file_get_contents(__DIR__.'/database.json'),true,16,JSON_THROW_ON_ERROR));
    atomic(function()use($address,$encoded) {
        $user=row("SELECT id FROM users WHERE email=? AND role='admin' FOR UPDATE",$address);
        if (!$user) reject(404,'Administrator not found.');
        $id=$user['id'];
        sql('UPDATE users SET password=? WHERE id=?',$encoded,$id);
        sql('DELETE FROM sessions WHERE user_id=?',$id);
        sql('DELETE FROM account_tokens WHERE user_id=?',$id);
        audit('account.local_recovery',null,$id);
    });
    echo "Administrator password reset and existing sessions revoked.\n";
} catch (HttpError $error) {
    fwrite(STDERR,$error->getMessage()."\n");
    exit(1);
} catch (Throwable) {
    fwrite(STDERR,"Recovery could not connect to the installation.\n");
    exit(1);
}
