<?php
declare(strict_types=1);

const IM_FIELDS=['logo','favicon','socialImage'];
const EXTENSIONS=['image/png'=>'png','image/jpeg'=>'jpg','image/webp'=>'webp'];

function publicUrl(mixed $value): string {
    $url=trim(field($value,512));
    if ($url==='') return '';
    $parts=parse_url($url);
    if (!$parts || !in_array(strtolower($parts['scheme'] ?? ''),['http','https'],true) || empty($parts['host']) ||
        isset($parts['user'],$parts['pass']) || isset($parts['user']) || isset($parts['query']) || isset($parts['fragment']) ||
        preg_match('/[\\\\?#\x00-\x20]/',$url)) reject(422,'Enter a complete HTTP(S) URL.');
    return rtrim($url,'/');
}
function brandSettings(array $settings): array {
    global $defaults;
    $result=array_intersect_key($settings,array_diff_key($defaults,array_flip(IM_FIELDS)))+$defaults;
    foreach (['name'=>80,'description'=>240,'tabTitle'=>100,'loginTitle'=>120,'loginDescription'=>240,
        'socialTitle'=>120,'socialDescription'=>240,'footerText'=>160] as $key=>$limit) {
        $result[$key]=trim(field($result[$key],$limit,$key==='name'));
    }
    $result['theme']=choice($result['theme'],['light','dark','system']);
    $result['accent']=strtoupper(field($result['accent'],7,true));
    if (!preg_match('/^#[0-9A-F]{6}$/D',$result['accent']) || !is_bool($result['attribution'])) reject(422,'Invalid appearance settings.');
    $result['appUrl']=publicUrl($result['appUrl']);
    $result['deliveryUrl']=publicUrl($result['deliveryUrl']);
    foreach (IM_FIELDS as $key) $result[$key]=null;
    return $result;
}
function brand(?array $installation): array {
    global $defaults;
    $stored=$installation ? json_decode($installation['branding'],true,32,JSON_THROW_ON_ERROR) : [];
    $brand=array_intersect_key($stored,$defaults)+$defaults;
    foreach (IM_FIELDS as $key) {
        $value=$brand[$key];
        $brand[$key]=is_string($value) && preg_match('/^[a-f0-9]{64}$/D',$value) ? '/branding-assets/'.$value : null;
    }
    return $brand;
}
function icon(array $brand): string {
    return $brand['favicon'] ?? $brand['logo'] ?? ($brand['name']==='M44 ImageHost' ? '/mark.svg' : '/generic-mark.svg');
}
function svgPixels(string $bytes,int $bound): string {
    if (!extension_loaded('imagick') || preg_match('/<!|<\?|&/',$bytes)) reject(422,'SVG requires Imagick and plain, static SVG markup.');
    $xml=new DOMDocument();
    if (!@$xml->loadXML($bytes,LIBXML_NONET|LIBXML_NOERROR|LIBXML_NOWARNING)) reject(422,'Invalid SVG.');
    $root=$xml->documentElement;
    if ($root->tagName!=='svg' || $root->namespaceURI!=='http://www.w3.org/2000/svg') reject(422,'Invalid SVG root.');
    $attributes=['width','height','viewBox','x','y','x1','x2','y1','y2','rx','ry','cx','cy','r','d','points','fill','stroke','stroke-width','fill-opacity','stroke-opacity','opacity','fill-rule','transform'];
    foreach ($xml->getElementsByTagName('*') as $node) {
        if ($node->namespaceURI!=='http://www.w3.org/2000/svg' ||
            !in_array($node->localName,['svg','g','path','rect','circle','ellipse','line','polygon','polyline'],true)) reject(422,'Unsupported SVG element.');
        foreach ($node->attributes as $attr) {
            if ($attr->namespaceURI || !in_array($attr->name,$attributes,true) ||
                strlen($attr->value)>65536 || !preg_match('/^[a-z0-9 .,#%()+\-]*$/iD',$attr->value) ||
                preg_match('/url\s*\(/i',$attr->value)) reject(422,'Unsupported SVG attribute.');
        }
    }
    $count=$xml->getElementsByTagName('*')->length;
    if ($count>250) reject(422,'The SVG contains too many shapes.');
    foreach (['width','height'] as $axis) {
        $size=$root->getAttribute($axis);
        if ($size && (!ctype_digit($size) || (int)$size>$bound)) reject(422,'SVG dimensions exceed the limit.');
        if (!$size) $root->setAttribute($axis,(string)min($bound,512));
    }
    $image=new Imagick();
    $image->setResourceLimit(Imagick::RESOURCETYPE_MEMORY,64*1024*1024);
    $image->setBackgroundColor(new ImagickPixel('transparent'));
    $image->readImageBlob($xml->saveXML($root));
    $image->setImageFormat('PNG');
    $result=$image->getImageBlob();
    $image->clear();
    return $result;
}
function icoPixels(string $bytes): string {
    if (strlen($bytes)<22) reject(422,'Invalid ICO image.');
    $count=unpack('v',substr($bytes,4,2))[1];
    if ($count<1 || $count>32 || strlen($bytes)<6+$count*16) reject(422,'Invalid ICO image.');
    $largest='';
    $area=0;
    for ($index=0;$index<$count;$index++) {
        $entry=substr($bytes,6+$index*16,16);
        $width=ord($entry[0]) ?: 256;
        $height=ord($entry[1]) ?: 256;
        $frame=unpack('Vsize/Voffset',substr($entry,8,8));
        if ($frame['offset']<6+$count*16 || $frame['size']<8 || $frame['offset']+$frame['size']>strlen($bytes)) reject(422,'Invalid ICO frame.');
        $contents=substr($bytes,$frame['offset'],$frame['size']);
        if (str_starts_with($contents,"\x89PNG\r\n\x1a\n")) {
            $info=@getimagesizefromstring($contents);
            if (!$info || $info[0]!==$width || $info[1]!==$height) reject(422,'Invalid ICO frame.');
            if ($width*$height>$area) { $largest=$contents; $area=$width*$height; }
        }
    }
    if ($largest==='') reject(422,'Use an ICO with a PNG frame or upload a PNG favicon.');
    return $largest;
}
function imageUpload(?array $file,int $limit,int $bound,string $purpose='library'): array {
    if (!$file || $file['error']!==UPLOAD_ERR_OK || $file['size']>$limit*1048576 || !is_uploaded_file($file['tmp_name'])) {
        reject(422,'Select a supported image within the upload limit.');
    }
    $bytes=file_get_contents($file['tmp_name']);
    if ($purpose==='favicon' && str_starts_with($bytes,"\0\0\1\0")) $bytes=icoPixels($bytes);
    if ($purpose!=='library' && preg_match('/^\s*<svg\b/',$bytes)) $bytes=svgPixels($bytes,$bound);
    $info=@getimagesizefromstring($bytes);
    $mime=$info['mime'] ?? '';
    if (!isset(EXTENSIONS[$mime]) || max($info[0],$info[1])>$bound || $info[0]*$info[1]>min(16777216,$bound*$bound)) {
        reject(422,'The image format or dimensions are unsupported.');
    }
    if (($mime==='image/png' && strpos(substr($bytes,0,65536),'acTL')!==false) ||
        ($mime==='image/webp' && strlen($bytes)>20 && substr($bytes,12,4)==='VP8X' && (ord($bytes[20])&2)!==0)) {
        reject(422,'Animated images are unsupported.');
    }
    $image=@imagecreatefromstring($bytes);
    if (!$image) reject(422,'The image could not be decoded.');
    if ($purpose==='profile') $mime='image/png';
    if ($mime!=='image/jpeg') { imagealphablending($image,false); imagesavealpha($image,true); }
    ob_start();
    try {
        $ok=match($mime) { 'image/jpeg'=>imagejpeg($image,null,88),'image/webp'=>imagewebp($image,null,86),default=>imagepng($image) };
        $clean=ob_get_contents();
    } finally { ob_end_clean(); }
    if (!$ok || !$clean || strlen($clean)>$limit*1048576) reject(422,'The processed image exceeds the upload limit.');
    return ['bytes'=>$clean,'mime'=>$mime,'width'=>imagesx($image),'height'=>imagesy($image)];
}
function objectPath(string $id): string {
    global $private;
    if (!preg_match('/^[a-f0-9]{64}$/D',$id)) reject(404,'Image not found.');
    return $private.'/objects/'.substr($id,0,2).'/'.$id;
}
function storeImage(array $image): string {
    $id=hash('sha256',$image['bytes']);
    $path=objectPath($id); $dir=dirname($path);
    if (!is_dir($dir) && !@mkdir($dir,0700,true) && !is_dir($dir)) throw new RuntimeException('Image storage cannot be created.');
    if (!is_file($path)) savePrivate($path,$image['bytes']);
    return $id;
}
function collectObject(?string $id): void {
    if (!$id) return;
    try {
        atomic(function()use($id) {
            sql('SELECT id FROM installation WHERE id=1 FOR UPDATE');
            $references=row('SELECT 1 FROM images WHERE object_id=? UNION ALL SELECT 1 FROM branding_assets WHERE id=?
                UNION ALL SELECT 1 FROM users WHERE avatar=? UNION ALL SELECT 1 FROM organizations WHERE logo=? LIMIT 1',
                $id,$id,$id,$id);
            $path=objectPath($id);
            if (!$references && is_file($path) && !@unlink($path)) throw new RuntimeException('Unable to reclaim an unused image object.');
        });
    } catch (Throwable) { error_log('ImageHost could not reclaim an unused image object.'); }
}
function prepareBrand(array $settings, array $files, array $saved=[]): array {
    $result=brandSettings($settings['branding'] ?? []);
    $remove=$settings['remove'] ?? [];
    if (!is_array($remove) || array_diff($remove,IM_FIELDS)) reject(422,'Invalid branding assets.');
    foreach (IM_FIELDS as $key) {
        $result[$key]=in_array($key,$remove,true) ? null : ($saved[$key] ?? null);
        if (!isset($files[$key])) continue;
        $image=imageUpload($files[$key],$key==='favicon' ? 1 : ($key==='socialImage' ? 4 : 2),
            $key==='favicon' ? 512 : 2048,$key);
        $result[$key]=storeImage($image);
        sql('INSERT IGNORE INTO branding_assets VALUES(?,?)',$result[$key],$image['mime']);
    }
    return $result;
}
function objectResponse(string $id,string $mime,string $cache,?string $filename=null): never {
    $path=objectPath($id);
    if (!is_file($path)) reject(404,'Image not found.');
    header('Content-Type: '.$mime);
    header('Content-Length: '.filesize($path));
    header('Cache-Control: '.$cache);
    if ($filename!==null) header("Content-Disposition: attachment; filename*=UTF-8''".rawurlencode($filename));
    if (($_SERVER['REQUEST_METHOD'] ?? '')!=='HEAD') readfile($path);
    exit;
}
