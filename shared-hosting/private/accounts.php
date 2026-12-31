<?php
declare(strict_types=1);

const ACCOUNT_FIELDS='id,email,role,status,display_name AS displayName,created,last_active AS lastActive,quota,deletion_requested AS deletionRequested';

function accountById(string $id): array {
    $account=row('SELECT '.ACCOUNT_FIELDS.' FROM users WHERE id=?',$id);
    if (!$account) reject(404,'Account not found.');
    return $account;
}
function revokeAccountSessions(string $id): void { sql('DELETE FROM sessions WHERE user_id=?',$id); }
function preventLastAdmin(array $account,string $role,string $status): void {
    if ($account['role']==='admin' && $account['status']==='active' && ($role!=='admin' || $status!=='active')) {
        $admins=rows("SELECT id FROM users WHERE role='admin' AND status='active' FOR UPDATE");
        if (count($admins)<=1) reject(409,'The installation needs at least one active administrator.');
    }
}
function accountRoutes(string $path,string $method): void {
    global $viewer,$sessionName,$sessionHash,$installed,$site,$private;
    if ($path==='/api/session') {
        if ($method==='GET') respond(['user'=>$viewer]);
        if ($method==='DELETE') {
            if ($sessionHash) sql('DELETE FROM sessions WHERE id=?',$sessionHash);
            setcookie($sessionName,'',cookieOptions(time()-3600));
            respond(null,204);
        }
        if ($method==='POST') {
            throttled('signin',20); $data=jsonBody();
            $address=email($data['email'] ?? null); $code=passwordValue($data['password'] ?? null);
            $account=row('SELECT id,email,role,password,status FROM users WHERE email=?',$address);
            if (!passwordValid($code,$account['password'] ?? null) || $account['status']!=='active') {
                audit('account.sign_in_rejected',null,$account['id'] ?? null); reject(401,'Email or password is incorrect.');
            }
            signIn($account);
            respond(['user'=>array_intersect_key($account,array_flip(['id','email','role']))]);
        }
    }
    if ($path==='/api/register' && $method==='POST') {
        if (!$site['registration']) reject(403,'Account registration is closed.');
        throttled('register',10); $data=jsonBody();
        $address=email($data['email'] ?? null); $encoded=passwordDigest(passwordValue($data['password'] ?? null));
        $id=registerUser($address,$encoded);
        signIn(['id'=>$id,'password'=>$encoded]);
        respond(['user'=>['id'=>$id,'email'=>$address,'role'=>'member']],201);
    }
    if ($path==='/api/account/activate' && $method==='POST') {
        throttled('activate',10); $data=jsonBody();
        $token=lookupInvite($data['code'] ?? null);
        $encoded=passwordDigest(passwordValue($data['password'] ?? null));
        atomic(function() use($token,$encoded) {
            $account=row('SELECT u.id,u.status FROM account_tokens t JOIN users u ON u.id=t.user_id WHERE t.token=? AND t.expires>? FOR UPDATE',$token,now());
            if (!$account || $account['status']==='suspended') reject(400,'This link is invalid, expired, or already used.');
            $id=$account['id'];
            sql("UPDATE users SET password=?,status='active' WHERE id=?",$encoded,$id);
            sql('DELETE FROM account_tokens WHERE user_id=?',$id);
            revokeAccountSessions($id);
            audit('account.recovery_redeemed',$id,$id);
        });
        respond(null,204);
    }
    if ($path==='/api/account' && $method==='GET') {
        $id=user()['id'];
        $profile=row('SELECT '.ACCOUNT_FIELDS.',biography,appearance,avatar IS NOT NULL AS hasAvatar,
            (SELECT COALESCE(SUM(size),0) FROM images WHERE owner=users.id AND org_id IS NULL) AS bytes FROM users WHERE id=?',$id);
        $profile['organizations']=rows('SELECT o.id,o.name,m.role FROM organizations o JOIN organization_members m ON m.org_id=o.id WHERE user_id=?',$id);
        respond($profile);
    }
    if ($path==='/api/account' && $method==='PATCH') {
        $id=user()['id']; $data=jsonBody();
        $saved=['displayName'=>field($data['displayName'] ?? null,80),'biography'=>field($data['biography'] ?? null,500),
            'appearance'=>isset($data['appearance']) ? choice($data['appearance'],['light','dark','system']) : null];
        sql('UPDATE users SET display_name=?,biography=?,appearance=? WHERE id=?',...array_merge(array_values($saved),[$id]));
        respond($saved);
    }
    if ($path==='/api/account/credentials' && $method==='PUT') {
        $id=user()['id']; throttled('credentials',10); $data=jsonBody();
        $old=passwordValue($data['currentPassword'] ?? null);
        if (!isset($data['email']) && !isset($data['password'])) reject(422,'Enter a new email or password.');
        $address=isset($data['email']) ? email($data['email']) : null;
        $password=isset($data['password']) ? passwordDigest(passwordValue($data['password'])) : null;
        $snapshot=row('SELECT password FROM users WHERE id=?',$id);
        if (!passwordValid($old,$snapshot['password'])) reject(401,'The current password is incorrect.');
        atomic(function() use($id,$address,$password,$snapshot) {
            $account=row('SELECT email,password,status FROM users WHERE id=? FOR UPDATE',$id);
            if ($account['status']!=='active' || $account['password']!==$snapshot['password']) reject(409,'Credentials changed. Sign in again.');
            if ($address && row('SELECT id FROM users WHERE email=? AND id!=?',$address,$id)) reject(409,'That email is already registered.');
            sql('UPDATE users SET email=?,password=? WHERE id=?',$address ?? $account['email'],$password ?? $account['password'],$id);
            sql('DELETE FROM account_tokens WHERE user_id=?',$id);
            revokeAccountSessions($id); audit('account.credentials_changed',$id,$id);
        });
        respond(null,204);
    }
    if ($path==='/api/account/sessions' && $method==='GET') {
        respond(rows('SELECT public_id AS id,created,expires,id=? AS current FROM sessions WHERE user_id=? AND expires>? ORDER BY expires DESC',
            $sessionHash,user()['id'],now()));
    }
    if ($method==='DELETE' && preg_match('~^/api/account/sessions/([a-f0-9]{32})$~D',$path,$match)) {
        sql('DELETE FROM sessions WHERE public_id=? AND user_id=?',$match[1],user()['id']); respond(null,204);
    }
    if ($path==='/api/account/deletion-request' && $method==='POST') {
        $id=user()['id']; sql('UPDATE users SET deletion_requested=? WHERE id=?',now(),$id);
        audit('account.deletion_requested',$id,$id); respond(null,204);
    }
    if ($path==='/api/account/avatar') {
        $id=user()['id'];
        if ($method==='GET') {
            $avatar=row('SELECT avatar FROM users WHERE id=?',$id)['avatar'];
            if (!$avatar) reject(404,'Profile photo not found.');
            objectResponse($avatar,'image/png','private, no-store');
        }
        if ($method==='POST') {
            $image=imageUpload($_FILES['image'] ?? null,2,2048,'profile');
            $previous=atomic(function()use($id,$image) {
                sql('SELECT id FROM installation WHERE id=1 FOR UPDATE');
                $account=row('SELECT avatar,status FROM users WHERE id=? FOR UPDATE',$id);
                if (!$account || $account['status']!=='active') reject(403,'Your account is unavailable.');
                sql('UPDATE users SET avatar=? WHERE id=?',storeImage($image),$id);
                return $account['avatar'];
            });
            collectObject($previous);
            respond(null,204);
        }
        if ($method==='DELETE') {
            $previous=atomic(function()use($id) {
                $account=row('SELECT avatar FROM users WHERE id=? FOR UPDATE',$id);
                sql('UPDATE users SET avatar=NULL WHERE id=?',$id);
                return $account['avatar'];
            });
            collectObject($previous);
            respond(null,204);
        }
    }
    if ($path==='/api/admin/users') {
        $actor=admin()['id'];
        if ($method==='GET') {
            $query='%'.field($_GET['q'] ?? '',100).'%';
            $state=choice($_GET['status'] ?? 'all',['all','active','invited','suspended']);
            $offset=integer($_GET['offset'] ?? 0,0,1000000);
            respond(rows('SELECT '.ACCOUNT_FIELDS.',(SELECT COUNT(*) FROM images WHERE owner=users.id AND org_id IS NULL) AS imageCount,
                (SELECT COALESCE(SUM(size),0) FROM images WHERE owner=users.id AND org_id IS NULL) AS bytes FROM users
                WHERE (email LIKE ? OR display_name LIKE ?) AND (?=\'all\' OR status=?) ORDER BY email LIMIT 51 OFFSET '.$offset,
                $query,$query,$state,$state));
        }
        if ($method==='POST') {
            throttled('create-account',20); $data=jsonBody();
            $address=email($data['email'] ?? null);
            $role=choice($data['role'] ?? 'member',['admin','member']);
            $name=field($data['name'] ?? '',80);
            $provided=isset($data['password']);
            $encoded=passwordDigest($provided ? passwordValue($data['password']) : bin2hex(random_bytes(32)));
            $result=atomic(function() use($address,$role,$encoded,$actor,$name,$provided) {
                $id=registerUser($address,$encoded,$role,$provided?'active':'invited',$name);
                audit($provided?'account.created':'account.invited',$actor,$id);
                return ['user'=>accountById($id),'code'=>$provided ? null : issueAccountCode($id)];
            });
            respond($result,201);
        }
    }
    if (preg_match('~^/api/admin/users/([a-f0-9-]{36})(?:/(organizations|sessions|recovery))?$~D',$path,$match)) {
        $actor=admin()['id']; $id=$match[1]; $part=$match[2] ?? '';
        if ($part==='organizations' && $method==='GET') respond(rows('SELECT o.id,o.name,m.role FROM organizations o
            JOIN organization_members m ON m.org_id=o.id WHERE m.user_id=? ORDER BY o.name',$id));
        if ($part==='recovery' && $method==='POST') {
            throttled('recovery',15);
            $code=atomic(function()use($id,$actor){
                $account=row('SELECT status FROM users WHERE id=? FOR UPDATE',$id);
                if (!$account || $account['status']==='suspended') reject(404,'An eligible account was not found.');
                audit('account.recovery_issued',$actor,$id);
                return issueAccountCode($id);
            });
            respond(['code'=>$code]);
        }
        if ($part==='sessions' && $method==='DELETE') {
            revokeAccountSessions($id); audit('account.sessions_revoked',$actor,$id); respond(null,204);
        }
        if ($part==='' && $method==='PATCH') {
            $data=jsonBody();
            $result=atomic(function() use($id,$actor,$data) {
                sql('SELECT id FROM installation WHERE id=1 FOR UPDATE');
                $account=accountById($id);
                $status=isset($data['status']) ? choice($data['status'],['suspended','active']) : $account['status'];
                $role=choice($data['role'] ?? $account['role'],['admin','member']);
                if ($account['status']==='invited' && $status==='active') reject(409,'Accept the invitation first.');
                preventLastAdmin($account,$role,$status);
                $quota=array_key_exists('quota',$data) ? (isset($data['quota']) ? integer($data['quota'],1,1048576) : null) : $account['quota'];
                sql('UPDATE users SET status=?,role=?,quota=? WHERE id=?',$status,$role,$quota,$id);
                if ($status!==$account['status'] || $role!==$account['role']) revokeAccountSessions($id);
                if ($status==='suspended') sql('DELETE FROM account_tokens WHERE user_id=?',$id);
                audit('account.access_updated',$actor,$id); return accountById($id);
            });
            respond($result);
        }
        if ($part==='' && $method==='DELETE') {
            $avatar=atomic(function() use($id,$actor) {
                sql('SELECT id FROM installation WHERE id=1 FOR UPDATE');
                preventLastAdmin(accountById($id),'member','suspended');
                if (row("SELECT 1 FROM images WHERE owner=? UNION SELECT 1 FROM collections WHERE owner=?
                    UNION SELECT 1 FROM organization_members WHERE user_id=? AND role='owner'",$id,$id,$id)) {
                    reject(409,'Suspend this account to retain its owned content.');
                }
                $avatar=row('SELECT avatar FROM users WHERE id=?',$id)['avatar'];
                sql('DELETE FROM users WHERE id=?',$id); audit('account.deleted',$actor,$id);
                return $avatar;
            });
            collectObject($avatar);
            respond(null,204);
        }
    }
    if ($path==='/api/admin/site') {
        $actor=admin()['id'];
        if ($method==='GET') respond($site);
        if ($method==='PUT') {
            $data=jsonBody(); $saved=[];
            foreach (['registration','landing','demo','galleries'] as $key) {
                if (!is_bool($data[$key] ?? null)) reject(422,'Invalid application settings.');
                $saved[$key]=$data[$key];
            }
            $saved['defaultVisibility']=choice($data['defaultVisibility'] ?? null,['private','unlisted','public']);
            $saved['repositoryUrl']=publicUrl($data['repositoryUrl'] ?? '');
            if ($saved['repositoryUrl'] && !str_starts_with(strtolower($saved['repositoryUrl']),'https://')) reject(422,'Use an HTTPS repository URL.');
            atomic(function() use($saved,$actor) {
                if (!hostedMode()) {
                    $saved=array_intersect_key($saved,array_flip(['registration','galleries','defaultVisibility'])) + savedSiteOptions();
                }
                sql("INSERT INTO site_settings VALUES('public_options',?) ON DUPLICATE KEY UPDATE value=VALUES(value)",json_encode($saved,JSON_THROW_ON_ERROR));
                audit('site.public_options_changed',$actor,null);
            });
            respond(siteOptions());
        }
    }
    if ($path==='/api/admin/audit' && $method==='GET') {
        admin();
        respond(rows('SELECT e.id,e.created,e.action,a.email AS actor,s.email AS subject
            FROM security_events e LEFT JOIN users a ON a.id=e.actor LEFT JOIN users s ON s.id=e.subject
            ORDER BY e.id DESC LIMIT 100'));
    }
    if ($path==='/api/admin/branding') {
        admin();
        if ($method==='GET') respond(['branding'=>brand($installed),'revision'=>$installed['revision']]);
        if ($method==='PUT') {
            [$form,$files]=formBody();
            try { $settings=json_decode(field($form['settings'] ?? null,16384,true),true,32,JSON_THROW_ON_ERROR); }
            catch (JsonException) { reject(422,'Invalid branding settings.'); }
            $result=atomic(function()use($settings,$files){
                $saved=row('SELECT * FROM installation WHERE id=1 FOR UPDATE');
                if ($saved['revision']!==integer($settings['revision'] ?? null,1,PHP_INT_MAX)) reject(409,'Branding changed in another session. Reload before saving.');
                $updated=prepareBrand($settings,$files,json_decode($saved['branding'],true,32,JSON_THROW_ON_ERROR));
                sql('UPDATE installation SET branding=?,revision=revision+1 WHERE id=1',json_encode($updated,JSON_THROW_ON_ERROR));
                return installation();
            });
            respond(['branding'=>brand($result),'revision'=>$result['revision']]);
        }
    }
    if ($path==='/api/admin/storage') {
        admin();
        if ($method==='GET') respond(['uploadLimit'=>$installed['upload_limit'],'storageLimit'=>$installed['storage_limit']]);
        if ($method==='PUT') {
            [$upload,$storage]=limits(jsonBody());
            sql('UPDATE installation SET upload_limit=?,storage_limit=? WHERE id=1',$upload,$storage);
            respond(['uploadLimit'=>$upload,'storageLimit'=>$storage]);
        }
    }
    if ($path==='/api/admin/health' && $method==='GET') {
        admin();
        respond(['version'=>'1.0.0','edition'=>'Shared Hosting','database'=>true,'storageAvailable'=>is_writable($private),
            'configured'=>true,'storageLimit'=>$installed['storage_limit'],'deliveryUrl'=>brand($installed)['deliveryUrl'],
            'migrations'=>array_column(rows('SELECT version FROM schema_migrations ORDER BY version'),'version')]
            +row('SELECT COUNT(*) AS images,COALESCE(SUM(size),0) AS bytes FROM images'));
    }
}
