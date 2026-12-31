<?php
declare(strict_types=1);

const LEVELS=['viewer'=>1,'contributor'=>2,'manager'=>3,'owner'=>4];
const MEMBER_ROLES=['viewer','contributor','manager'];
const COLLECTION_GRANTS='(
    EXISTS(SELECT 1 FROM collection_shares s WHERE s.collection_id=c.id AND s.user_id=u.id)
    OR EXISTS(SELECT 1 FROM collection_org_shares s JOIN organization_members m ON m.org_id=s.org_id WHERE s.collection_id=c.id AND m.user_id=u.id)
)';
function requireOrg(string $id,string $user,string $minimum): string {
    $role=orgRole($id,$user);
    if (!$role) reject(404,'Workspace not found.');
    if (LEVELS[$role]<LEVELS[$minimum]) reject(403,'Your workspace role cannot perform this action.');
    return $role;
}
function workspaceFields(array $data): array {
    return [trim(field($data['name'] ?? null,100,true)),trim(field($data['description'] ?? '',500))];
}
function mayEditCollection(?array $group,string $user): bool {
    return $group && ($group['org_id'] ? (LEVELS[orgRole($group['org_id'],$user) ?? ''] ?? 0)>=LEVELS['manager'] : $group['owner']===$user);
}
function collectionImages(string $id): array {
    return rows('SELECT i.* FROM images i JOIN collection_images ci ON ci.image_id=i.id WHERE ci.collection_id=? ORDER BY i.created DESC',$id);
}

function organizationRoutes(string $path,string $method): void {
    if ($path==='/api/organizations' && $method==='GET') respond(rows('SELECT o.id,o.name,o.description,m.role
        FROM organizations o JOIN organization_members m ON m.org_id=o.id WHERE m.user_id=? ORDER BY o.name',user()['id']));
    if ($path==='/api/admin/organizations' && $method==='GET') {
        admin();
        respond(rows('SELECT o.id,o.name,o.created,(SELECT COUNT(*) FROM organization_members WHERE org_id=o.id) AS members,
            (SELECT COALESCE(SUM(size),0) FROM images WHERE org_id=o.id) AS bytes FROM organizations o ORDER BY o.created DESC LIMIT 200'));
    }
    if ($path==='/api/organizations' && $method==='POST') {
        $user=user()['id']; [$name,$description]=workspaceFields(jsonBody()); $id=uuid();
        atomic(function()use($user,$name,$description,$id) {
            sql('INSERT INTO organizations(id,name,description,created) VALUES(?,?,?,?)',$id,$name,$description,now());
            sql("INSERT INTO organization_members VALUES(?,?,'owner')",$id,$user);
            audit('organization.created',$user,$id);
        });
        respond(['id'=>$id,'name'=>$name,'description'=>$description,'role'=>'owner'],201);
    }
    if ($path==='/api/organization-invites' && $method==='POST') {
        $user=user(); $token=lookupInvite(jsonBody()['code'] ?? null);
        $id=atomic(function()use($user,$token){
            $invite=row('SELECT * FROM organization_invites WHERE token=? AND email=? AND expires>? FOR UPDATE',$token,$user['email'],now());
            if (!$invite) reject(404,'Invitation is invalid or expired.');
            sql('INSERT INTO organization_members VALUES(?,?,?) ON DUPLICATE KEY UPDATE role=role',$invite['org_id'],$user['id'],$invite['role']);
            sql('DELETE FROM organization_invites WHERE token=?',$token);
            audit('organization.invite_accepted',$user['id'],$invite['org_id']);
            return $invite['org_id'];
        });
        respond(['id'=>$id]);
    }
    if (!preg_match('~^/api/organizations/([a-f0-9-]{36})(?:/(invites|logo|ownership|members)(?:/([a-f0-9-]{36}))?)?$~D',$path,$match)) return;
    $user=user()['id']; $id=$match[1]; $action=$match[2] ?? ''; $member=$match[3] ?? null;
    if ($method==='GET') {
        $role=requireOrg($id,$user,'viewer');
        $data=row('SELECT id,name,description,logo FROM organizations WHERE id=?',$id);
        if ($action==='logo') {
            if (!$data['logo']) reject(404,'Logo not found.');
            objectResponse($data['logo'],'image/png','private, no-store');
        }
        if ($action==='') {
            $members=rows('SELECT u.id,u.display_name AS displayName,m.role,'.(LEVELS[$role]>=3 ? 'u.email' : 'NULL AS email').
                ' FROM organization_members m JOIN users u ON u.id=m.user_id WHERE m.org_id=? ORDER BY u.display_name,u.id',$id);
            respond(['id'=>$id,'name'=>$data['name'],'description'=>$data['description'],'hasLogo'=>(bool)$data['logo'],
                'role'=>$role,'members'=>$members]+visibilityCounts('org_id=?',$id));
        }
    }
    if ($method==='POST' && $action==='logo') {
        requireOrg($id,$user,'manager');
        $image=imageUpload($_FILES['image'] ?? null,2,2048,'profile');
        $previous=atomic(function()use($id,$user,$image) {
            sql('SELECT id FROM installation WHERE id=1 FOR UPDATE');
            $org=row('SELECT logo FROM organizations WHERE id=? FOR UPDATE',$id);
            requireOrg($id,$user,'manager');
            sql('UPDATE organizations SET logo=? WHERE id=?',storeImage($image),$id);
            return $org['logo'];
        });
        collectObject($previous);
        respond(null,204);
    }
    if ($method==='POST' && $action==='invites') {
        $data=jsonBody();
        $address=email($data['email'] ?? null); $role=choice($data['role'] ?? null,MEMBER_ROLES); $code=bin2hex(random_bytes(32));
        atomic(function()use($id,$user,$address,$role,$code){
            sql('SELECT id FROM organizations WHERE id=? FOR UPDATE',$id); requireOrg($id,$user,'manager');
            $stamp=now();
            sql('DELETE FROM organization_invites WHERE expires<=? OR (org_id=? AND email=?)',$stamp,$id,$address);
            sql('INSERT INTO organization_invites VALUES(?,?,?,?,?)',hash('sha256',$code),$id,$address,$role,$stamp+86400000);
            audit('organization.invited',$user,$id);
        });
        respond(['code'=>$code],201);
    }
    if ($method==='POST' && $action==='ownership') {
        $target=keyValue(jsonBody()['user'] ?? null);
        atomic(function()use($id,$user,$target) {
            sql('SELECT id FROM organizations WHERE id=? FOR UPDATE',$id); requireOrg($id,$user,'owner');
            if ($target===$user || !orgRole($id,$target) || !row("SELECT 1 FROM users WHERE id=? AND status='active'",$target)) {
                reject(422,'Select another active organization member.');
            }
            sql("UPDATE organization_members SET role='owner' WHERE org_id=? AND user_id=?",$id,$target);
            sql("UPDATE organization_members SET role='manager' WHERE org_id=? AND user_id=?",$id,$user);
            audit('organization.owner_transferred',$user,$target);
        });
        respond(null,204);
    }
    if ($member && $action==='members' && in_array($method,['PATCH','DELETE'],true)) {
        $role=$method==='PATCH' ? choice(jsonBody()['role'] ?? null,MEMBER_ROLES) : null;
        atomic(function() use($id,$member,$user,$role) {
            sql('SELECT id FROM organizations WHERE id=? FOR UPDATE',$id); requireOrg($id,$user,'manager');
            $current=orgRole($id,$member);
            if (!$current) reject(404,'Member not found.');
            if ($current==='owner') reject(409,'Transfer ownership before changing the owner’s membership.');
            if ($role) sql('UPDATE organization_members SET role=? WHERE org_id=? AND user_id=?',$role,$id,$member);
            else sql('DELETE FROM organization_members WHERE org_id=? AND user_id=?',$id,$member);
            audit($role?'organization.role_changed':'organization.member_removed',$user,$member);
        });
        respond(null,204);
    }
    if ($method==='PATCH' && $action==='') {
        [$name,$description]=workspaceFields(jsonBody());
        atomic(function()use($id,$user,$name,$description) {
            sql('SELECT id FROM organizations WHERE id=? FOR UPDATE',$id); requireOrg($id,$user,'manager');
            sql('UPDATE organizations SET name=?,description=? WHERE id=?',$name,$description,$id);
        });
        respond(['id'=>$id,'name'=>$name,'description'=>$description]);
    }
    if ($method==='DELETE' && $action==='') {
        $logo=atomic(function()use($id,$user){
            $org=row('SELECT logo FROM organizations WHERE id=? FOR UPDATE',$id); requireOrg($id,$user,'owner');
            if (row('SELECT 1 FROM images WHERE org_id=? UNION SELECT 1 FROM collections WHERE org_id=?',$id,$id)) {
                reject(409,'Remove the workspace’s images and collections before deleting it.');
            }
            sql('DELETE FROM organizations WHERE id=?',$id); audit('organization.deleted',$user,$id);
            return $org['logo'];
        });
        collectObject($logo);
        respond(null,204);
    }
}

function collectionRoutes(string $path,string $method): void {
    if ($path==='/api/collections' && $method==='GET') {
        $user=user()['id'];
        if (isset($_GET['org'])) {
            $org=keyValue($_GET['org']); requireOrg($org,$user,'viewer');
            respond(rows('SELECT * FROM collections WHERE org_id=? ORDER BY created DESC',$org));
        }
        respond(rows('SELECT * FROM collections WHERE org_id IS NULL AND owner=? ORDER BY created DESC',$user));
    }
    if ($path==='/api/shared/collections' && $method==='GET') {
        respond(rows("SELECT c.* FROM collections c JOIN users u ON u.id=? AND u.status='active'
           WHERE c.owner!=u.id AND ".COLLECTION_GRANTS.' ORDER BY c.created DESC',user()['id']));
    }
    if ($path==='/api/collections' && $method==='POST') {
        $user=user()['id']; $data=jsonBody(); [$name,$description]=workspaceFields($data);
        $org=isset($data['org']) ? keyValue($data['org']) : null;
        if ($org) requireOrg($org,$user,'manager');
        $id=uuid();
        sql('INSERT INTO collections(id,owner,org_id,name,description,created) VALUES(?,?,?,?,?,?)',$id,$user,$org,$name,$description,now());
        respond(row('SELECT * FROM collections WHERE id=?',$id),201);
    }
    if (!preg_match('~^/api/collections/([a-f0-9-]{36})(?:/images/([a-f0-9-]{36}))?$~D',$path,$match)) return;
    $id=$match[1]; $image=$match[2] ?? null; $user=user()['id'];
    $group=row('SELECT * FROM collections WHERE id=?',$id);
    $editable=mayEditCollection($group,$user);
    if ($method==='GET' && !$image) {
        if (!$group || (!$editable && !orgRole($group['org_id'],$user) &&
            !row("SELECT 1 FROM collections c JOIN users u ON u.id=? AND u.status='active' WHERE c.id=? AND ".COLLECTION_GRANTS,$user,$id))) {
            reject(404,'Collection not found.');
        }
        respond($group+['editable'=>$editable,'images'=>array_map(fn($item)=>imageRecord($item,$user),collectionImages($id))]);
    }
    if (!$editable) reject(404,'Collection not found.');
    if ($method==='PATCH' && !$image) {
        $data=jsonBody(); [$name,$description]=workspaceFields($data);
        $cover=isset($data['cover']) ? keyValue($data['cover']) : null;
        if ($cover && !row('SELECT 1 FROM collection_images WHERE collection_id=? AND image_id=?',$id,$cover)) reject(422,'Select an image in this collection.');
        if (!is_bool($data['public'] ?? false)) reject(422,'Invalid gallery visibility.');
        sql('UPDATE collections SET name=?,description=?,cover=?,public=? WHERE id=?',$name,$description,$cover,(int)($data['public'] ?? false),$id);
        respond(row('SELECT * FROM collections WHERE id=?',$id));
    }
    if ($method==='PUT' && $image) {
        $entry=row('SELECT owner,org_id FROM images WHERE id=?',$image);
        if (!$entry || $entry['org_id']!==$group['org_id'] || (!$entry['org_id'] && $entry['owner']!==$group['owner'])) {
            reject(404,'Image not found in this workspace.');
        }
        sql('INSERT INTO collection_images VALUES(?,?) ON DUPLICATE KEY UPDATE image_id=image_id',$id,$image);
        respond(null,204);
    }
    if ($method==='DELETE') {
        if ($image) atomic(function()use($id,$image) {
            sql('DELETE FROM collection_images WHERE collection_id=? AND image_id=?',$id,$image);
            sql('UPDATE collections SET cover=NULL WHERE id=? AND cover=?',$id,$image);
        });
        else sql('DELETE FROM collections WHERE id=?',$id);
        respond(null,204);
    }
}

function sharingRoutes(string $path,string $method): void {
    if (!preg_match('~^/api/(images|collections)/([a-f0-9-]{36})/shares(?:/(users|organizations)/([a-f0-9-]{36}))?$~D',$path,$match)) return;
    [$unused,$resource,$id]=$match;
    $user=user()['id'];
    $entity=$resource==='images'?'image':'collection';
    $object=row("SELECT * FROM $resource WHERE id=?",$id);
    $allowed=$resource==='images' ? mayShare($object,$user) : mayEditCollection($object,$user);
    if (!$allowed) reject(404,'Resource not found.');
    $userTable=$entity.'_shares'; $orgTable=$entity.'_org_shares'; $column=$entity.'_id';
    if ($method==='GET' && !isset($match[3])) {
        respond(['users'=>rows("SELECT u.id,u.email FROM $userTable s JOIN users u ON u.id=s.user_id WHERE s.$column=? ORDER BY u.email",$id),
            'organizations'=>rows("SELECT o.id,o.name FROM $orgTable s JOIN organizations o ON o.id=s.org_id WHERE s.$column=? ORDER BY o.name",$id)]);
    }
    if ($method==='POST' && !isset($match[3])) {
        $data=jsonBody();
        if (isset($data['email'])) {
            $target=row("SELECT id FROM users WHERE email=? AND status='active'",email($data['email']));
            if (!$target) reject(404,'An active account with that email was not found.');
            sql("INSERT INTO $userTable VALUES(?,?) ON DUPLICATE KEY UPDATE user_id=user_id",$id,$target['id']);
        } else {
            $org=keyValue($data['organization'] ?? null); requireOrg($org,$user,'viewer');
            sql("INSERT INTO $orgTable VALUES(?,?) ON DUPLICATE KEY UPDATE org_id=org_id",$id,$org);
        }
        audit($entity.'.share_granted',$user,$id); respond(null,204);
    }
    if ($method==='DELETE' && isset($match[4])) {
        if ($match[3]==='users') sql("DELETE FROM $userTable WHERE $column=? AND user_id=?",$id,$match[4]);
        else sql("DELETE FROM $orgTable WHERE $column=? AND org_id=?",$id,$match[4]);
        audit($entity.'.share_revoked',$user,$id); respond(null,204);
    }
}

function workspaceRoutes(string $path,string $method): void {
    global $site;
    organizationRoutes($path,$method);
    collectionRoutes($path,$method);
    sharingRoutes($path,$method);
    if ($method==='GET' && $path==='/api/galleries') {
        if (!$site['galleries']) reject(404,'Public galleries are disabled.');
        respond(rows('SELECT id,name,description FROM collections WHERE public=1 ORDER BY created DESC LIMIT 100'));
    }
    if ($method==='GET' && preg_match('~^/api/galleries/([a-f0-9-]{36})$~D',$path,$match)) {
        $gallery=$site['galleries'] ? row('SELECT id,name,description,cover FROM collections WHERE id=? AND public=1',$match[1]) : null;
        if (!$gallery) reject(404,'Gallery not found.');
        $images=rows("SELECT i.* FROM images i JOIN collection_images c ON c.image_id=i.id
            WHERE c.collection_id=? AND i.visibility='public' ORDER BY i.created DESC",$match[1]);
        if (!in_array($gallery['cover'],array_column($images,'id'),true)) $gallery['cover']=null;
        $gallery['images']=array_map(fn($image)=>array_intersect_key(imageRecord($image),array_flip(['id','name','url','preview','width','height'])),$images);
        respond($gallery);
    }
}
