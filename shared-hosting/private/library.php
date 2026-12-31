<?php
declare(strict_types=1);

const VISIBILITY=['private','unlisted','public'];
const IMAGE_GRANTS='(
    EXISTS(SELECT 1 FROM image_shares s WHERE s.image_id=i.id AND s.user_id=u.id)
    OR EXISTS(SELECT 1 FROM image_org_shares s JOIN organization_members m ON m.org_id=s.org_id WHERE s.image_id=i.id AND m.user_id=u.id)
    OR EXISTS(SELECT 1 FROM collection_images c JOIN collection_shares s ON s.collection_id=c.collection_id WHERE c.image_id=i.id AND s.user_id=u.id)
    OR EXISTS(SELECT 1 FROM collection_images c JOIN collection_org_shares s ON s.collection_id=c.collection_id
      JOIN organization_members m ON m.org_id=s.org_id WHERE c.image_id=i.id AND m.user_id=u.id)
)';
function keyValue(mixed $value): string {
    if (!is_string($value) || !preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D',$value)) reject(422,'Invalid identifier.');
    return $value;
}
function orgRole(?string $org,?string $id): ?string {
    return ($org && $id) ? (row('SELECT role FROM organization_members WHERE org_id=? AND user_id=?',$org,$id)['role'] ?? null) : null;
}
function mayEdit(?array $image,?string $id): bool {
    if (!$image || !$id) return false;
    if (!$image['org_id']) return $image['owner']===$id;
    $role=orgRole($image['org_id'],$id);
    return in_array($role,['owner','manager'],true) || $role==='contributor' && $image['owner']===$id;
}
function mayShare(?array $image,?string $id): bool {
    if (!$image || !$id) return false;
    return !$image['org_id'] ? $image['owner']===$id : in_array(orgRole($image['org_id'],$id),['owner','manager'],true);
}
function mayRead(?array $image,?string $id): bool {
    if (!$image) return false;
    if ($image['visibility']!=='private') return true;
    if (!$id) return false;
    if ($image['org_id'] ? orgRole($image['org_id'],$id) : $image['owner']===$id) return true;
    return (bool) row("SELECT 1 FROM images i JOIN users u ON u.id=? AND u.status='active' WHERE i.id=? AND ".IMAGE_GRANTS,$id,$image['id']);
}
function shareRows(string $id,int $offset): array {
    return rows("SELECT i.* FROM images i JOIN users u ON u.id=? AND u.status='active'
      WHERE (i.owner!=u.id OR i.org_id IS NOT NULL) AND ".IMAGE_GRANTS.' ORDER BY i.created DESC LIMIT 51 OFFSET '.$offset,$id);
}
function imageRecord(array $image,?string $user=null): array {
    global $base,$installed;
    $brand=brand($installed);
    $key=$image['id'].'.'.EXTENSIONS[$image['mime']];
    $prefix=$image['visibility']!=='private' && $brand['deliveryUrl'] ? $brand['deliveryUrl'] : ($brand['appUrl'] ?: $base).'/images';
    return array_intersect_key($image,array_flip(['id','name','size','created','mime','visibility','width','height']))+
        ['originalName'=>$image['original_name'] ?: $image['name'],'editable'=>mayEdit($image,$user),'shareable'=>mayShare($image,$user),
         'url'=>$prefix.'/'.$key,'preview'=>'/images/'.$key];
}
function visibilityCounts(string $scope,string $id): array {
    return row('SELECT COUNT(*) AS imageCount,COALESCE(SUM(size),0) AS bytes FROM images WHERE '.$scope,$id);
}
function libraryRoutes(string $path,string $method): void {
    global $viewer,$installed,$site;
    if (preg_match('~^/(?:images/)?([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\.(png|jpg|webp))?$~D',$path,$match)) {
        if (!in_array($method,['GET','HEAD'],true)) reject(405,'Method not allowed.');
        $image=row('SELECT * FROM images WHERE id=?',$match[1]);
        if (!mayRead($image,$viewer['id'] ?? null) || isset($match[2]) && $match[2]!==EXTENSIONS[$image['mime']]) reject(404,'Image not found.');
        $name=($_GET['download'] ?? '')==='1' ? pathinfo($image['name'],PATHINFO_FILENAME).'.'.EXTENSIONS[$image['mime']] : null;
        objectResponse($image['object_id'],$image['mime'],'private, no-store',$name);
    }
    if ($path==='/api/images') {
        $id=user()['id'];
        $org=isset($_GET['org']) ? keyValue($_GET['org']) : null;
        $role=orgRole($org,$id);
        if ($method==='GET') {
            if ($org && !$role) reject(404,'Workspace not found.');
            $q=field($_GET['q'] ?? '',160);
            $visibility=isset($_GET['visibility']) ? choice($_GET['visibility'],VISIBILITY) : null;
            $format=isset($_GET['format']) ? 'image/'.choice($_GET['format'],['png','jpeg','webp']) : null;
            $sort=choice($_GET['sort'] ?? 'newest',['newest','oldest','name','size']);
            $columns=['newest'=>'created DESC,id','oldest'=>'created,id','name'=>'name,id','size'=>'size DESC,id'];
            $offset=integer($_GET['offset'] ?? 0,0,1000000);
            $scope=$org ? 'org_id=?' : 'org_id IS NULL AND owner=?';
            $images=rows("SELECT * FROM images WHERE $scope AND LOCATE(LOWER(?),LOWER(name))>0 AND (? IS NULL OR visibility=?)
                AND (? IS NULL OR mime=?) ORDER BY ".$columns[$sort].' LIMIT 200 OFFSET '.$offset,
                $org ?? $id,$q,$visibility,$visibility,$format,$format);
            respond(array_map(fn($item)=>imageRecord($item,$id),$images));
        }
        if ($method==='POST') {
            if ($org && !in_array($role,['contributor','manager','owner'],true)) reject(403,'Your workspace role cannot upload images.');
            $image=imageUpload($_FILES['image'] ?? null,$installed['upload_limit'],4096);
            $name=substr(basename(str_replace('\\','/',$_FILES['image']['name'])),0,160);
            if (!preg_match('//u',$name)) $name='Image';
            $size=strlen($image['bytes']);
            $result=atomic(function()use($image,$id,$org,$name,$size,$site) {
                $limits=row('SELECT upload_limit,storage_limit FROM installation WHERE id=1 FOR UPDATE');
                if ($org && !in_array(orgRole($org,$id),['contributor','manager','owner'],true)) reject(403,'Your workspace role cannot upload images.');
                $account=row('SELECT quota,status FROM users WHERE id=?',$id);
                if ($account['status']!=='active') reject(403,'Your account is unavailable.');
                $bytes=row('SELECT COALESCE(SUM(size),0) AS bytes FROM images')['bytes'];
                if ($bytes+$size>$limits['storage_limit']*1048576 || $size>$limits['upload_limit']*1048576) reject(409,'The image exceeds the installation limits.');
                if (!$org && $account['quota'] && visibilityCounts('owner=? AND org_id IS NULL',$id)['bytes']+$size>$account['quota']*1048576) {
                    reject(409,'Your personal storage quota has been reached.');
                }
                $key=uuid();
                sql('INSERT INTO images(id,object_id,mime,owner,name,size,created,visibility,width,height,original_name,org_id)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',$key,storeImage($image),$image['mime'],$id,$name,$size,now(),
                    orgRole($org,$id)==='contributor' ? 'private' : $site['defaultVisibility'],$image['width'],$image['height'],$name,$org);
                return imageRecord(row('SELECT * FROM images WHERE id=?',$key),$id);
            });
            respond($result,201);
        }
    }
    if ($path==='/api/shared/images' && $method==='GET') {
        $id=user()['id']; $offset=integer($_GET['offset'] ?? 0,0,1000000);
        respond(array_map(fn($image)=>imageRecord($image,$id),shareRows($id,$offset)));
    }
    if ($path==='/api/dashboard' && $method==='GET') {
        $id=user()['id']; $shared=count(shareRows($id,0));
        respond(visibilityCounts('owner=? AND org_id IS NULL',$id)+[
            'organizations'=>row('SELECT COUNT(*) AS total FROM organization_members WHERE user_id=?',$id)['total'],
            'sharedCount'=>$shared>50 ? '50+' : $shared,
            'collections'=>rows('SELECT id,name FROM collections WHERE owner=? AND org_id IS NULL ORDER BY created DESC LIMIT 3',$id)
        ]);
    }
    if ($method==='GET' && preg_match('~^/api/images/([a-f0-9-]{36})$~D',$path,$match)) {
        $id=user()['id'];
        $image=row('SELECT * FROM images WHERE id=?',$match[1]);
        if (!mayRead($image,$id)) reject(404,'Image not found.');
        respond(array_intersect_key(imageRecord($image,$id),array_flip(['id','name','preview'])));
    }
    if (preg_match('~^/api/images/([a-f0-9-]{36})$~D',$path,$match) && in_array($method,['PATCH','DELETE'],true)) {
        $id=user()['id']; $key=$match[1];
        $data=$method==='PATCH' ? jsonBody() : [];
        $result=atomic(function() use($id,$key,$method,$data){
            $image=row('SELECT * FROM images WHERE id=? FOR UPDATE',$key);
            if (!mayEdit($image,$id)) reject(404,'Image not found.');
            if ($method==='DELETE') {
                sql('DELETE FROM images WHERE id=?',$key); audit('image.deleted',$id,$key);
                return $image['object_id'];
            }
            $name=isset($data['name']) ? trim(field($data['name'],160,true)) : $image['name'];
            $visibility=choice($data['visibility'] ?? $image['visibility'],VISIBILITY);
            if ($visibility!==$image['visibility'] && !mayShare($image,$id)) reject(403,'Only a workspace manager can publish or change sharing.');
            sql('UPDATE images SET name=?,visibility=? WHERE id=?',$name,$visibility,$key);
            if ($visibility!==$image['visibility']) audit('image.visibility_changed',$id,$key);
            return imageRecord(row('SELECT * FROM images WHERE id=?',$key),$id);
        });
        if ($method==='DELETE') { collectObject($result); respond(null,204); }
        respond($result);
    }
}
