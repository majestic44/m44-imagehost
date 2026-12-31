<?php
declare(strict_types=1);

ini_set('display_errors','0');
umask(0077);
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
$configuredPrivate=getenv('M44_PRIVATE_DIR') ?: dirname(__DIR__).'/private';
$private=realpath($configuredPrivate);
$root=realpath($_SERVER['DOCUMENT_ROOT'] ?? __DIR__);
if (!$private || !$root || $private===$root || str_starts_with($private,$root.DIRECTORY_SEPARATOR)) {
    http_response_code(503);
    exit('ImageHost requires a private directory outside the web document root.');
}
require $private.'/core.php';
require $private.'/media.php';
require $private.'/accounts.php';
require $private.'/discord.php';
require $private.'/library.php';
require $private.'/workspaces.php';

$method=$_SERVER['REQUEST_METHOD'] ?? 'GET';
$base=getenv('M44_BASE_PATH') ?: rtrim(str_replace('\\','/',dirname($_SERVER['SCRIPT_NAME'] ?? '/index.php')),'/');
if ($base==='.') $base='';
$uri=parse_url($_SERVER['REQUEST_URI'] ?? '/',PHP_URL_PATH) ?: '/';
if ($base && (!preg_match('~^(/[A-Za-z0-9_-]+)+$~D',$base) || ($uri!==$base && !str_starts_with($uri,$base.'/')))) {
    http_response_code(404);
    exit('Page not found.');
}
$path=substr($uri,strlen($base)) ?: '/';
$allowHttp=getenv('M44_ALLOW_HTTP')==='1';
$db=null;
$installed=null;
$viewer=null;
$sessionHash=null;
$sessionName='';

function readConfig(string $file): array {
    return is_file($file) ? json_decode(file_get_contents($file),true,32,JSON_THROW_ON_ERROR) : [];
}
function preflight(): array {
    global $private,$allowHttp;
    $uploadMax=hostUploadLimit();
    $checks=['php'=>PHP_VERSION_ID>=80400,'pdo_mysql'=>extension_loaded('pdo_mysql'),
        'fileinfo'=>extension_loaded('fileinfo'),'dom'=>extension_loaded('dom'),'gd'=>extension_loaded('gd'),
        'png'=>function_exists('imagepng'),'jpeg'=>function_exists('imagejpeg'),'webp'=>function_exists('imagewebp'),
        'apacheRewrite'=>str_contains(PHP_SAPI,'apache') || ($_SERVER['REDIRECT_STATUS'] ?? '')==='200',
        'privateStorage'=>is_writable($private),'https'=>$allowHttp || !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS']!=='off',
        'uploadCapacity'=>$uploadMax>=1];
    return ['ready'=>!in_array(false,$checks,true),'checks'=>$checks,'svg'=>extension_loaded('imagick'),'uploadMax'=>$uploadMax];
}
function bootstrapGuard(): void {
    global $private,$installed;
    if ($installed) reject(409,'Initial setup is already complete.');
    $path=$private.'/setup-token.txt';
    $token=is_file($path) ? trim(file_get_contents($path)) : '';
    if (strlen($token)<32) reject(503,'Place a randomly generated setup token in the private directory.');
    $given=$_SERVER['HTTP_X_SETUP_TOKEN'] ?? '';
    if (strlen($given)>512 || !hash_equals(hash('sha256',$token),hash('sha256',$given))) reject(401,'Enter the installation setup token.');
}
function installation(): ?array { return row('SELECT * FROM installation WHERE id=1'); }
function hostedMode(): bool { return getenv('IMAGEHOST_MODE')==='hosted'; }
function savedSiteOptions(): array {
    $settings=row("SELECT value FROM site_settings WHERE `key`='public_options'");
    return $settings ? json_decode($settings['value'],true,16,JSON_THROW_ON_ERROR) : [];
}
function siteOptions(): array {
    $hosted=hostedMode();
    $defaults=['registration'=>$hosted,'landing'=>$hosted,'demo'=>$hosted,'galleries'=>$hosted,
        'defaultVisibility'=>'private','repositoryUrl'=>''];
    $restricted=$hosted ? [] : ['landing'=>false,'demo'=>false,'repositoryUrl'=>''];
    return $restricted + savedSiteOptions() + $defaults;
}
function limits(array $data): array {
    return [integer($data['uploadLimit'] ?? null,1,hostUploadLimit()),integer($data['storageLimit'] ?? null,20,1048576)];
}
function hostUploadLimit(): int {
    $upload=ini_parse_quantity(ini_get('upload_max_filesize'));
    $post=ini_parse_quantity(ini_get('post_max_size'));
    $allowance=min(20*1048576,$upload>0 ? $upload : PHP_INT_MAX,$post>0 ? max(0,$post-65536) : PHP_INT_MAX);
    return intdiv($allowance,1048576);
}
function htmlPage(string $title,array $brand,bool $closed): never {
    global $base;
    $escape=fn($value)=>htmlspecialchars((string)$value,ENT_QUOTES|ENT_SUBSTITUTE,'UTF-8');
    $html=file_get_contents(__DIR__.'/index.html');
    $tab=$brand['tabTitle'] ?: $brand['name'];
    $head='<title>'.$escape($title ? $title.' · '.$tab : $tab).'</title><link rel="icon" href="'.$escape($base.icon($brand)).'">';
    foreach (['description'=>$brand['description'],'og:title'=>$brand['socialTitle'] ?: $brand['name'],
        'og:description'=>$brand['socialDescription'] ?: $brand['description'],'og:url'=>$brand['appUrl']] as $tag=>$value) {
        if ($value!=='') $head.='<meta '.(str_starts_with($tag,'og:') ? 'property' : 'name').'="'.$tag.'" content="'.$escape($value).'">';
    }
    $head.='<script type="application/json" id="imagehost-branding">'.json_encode($brand,JSON_HEX_TAG|JSON_UNESCAPED_SLASHES).'</script>';
    $html=preg_replace('/(src|href)="(?:\.)?\/assets\//u','$1="'.$escape($base).'/assets/',$html);
    $html=str_replace('<html lang="en">','<html lang="en" data-ih-edition="shared-hosting" data-ih-base="'.$escape($base).
        '" data-ih-theme="'.$escape($brand['theme']).'"'.($closed?' data-ih-registration="closed"':'').
        (hostedMode()?'':' data-ih-self-hosted=""').'>',$html);
    header('Cache-Control: no-store');
    header('Content-Type: text/html; charset=UTF-8');
    echo str_replace('<!-- runtime-branding -->',$head,$html);
    exit;
}

try {
    $defaults=readConfig($private.'/branding-defaults.json');
    $pages=readConfig($private.'/pages.json');
    if ($path==='/api/setup/preflight' && $method==='GET') respond(preflight());
    $config=readConfig($private.'/database.json');
    if ($config) {
        $db=connection($config);
        $installed=installation();
    }
    if (str_starts_with($path,'/api/') && !in_array($method,['GET','HEAD','OPTIONS'],true) &&
        (($_SERVER['HTTP_X_IMAGEHOST_REQUEST'] ?? '')!=='1' ||
         isset($_SERVER['HTTP_SEC_FETCH_SITE']) && $_SERVER['HTTP_SEC_FETCH_SITE']!=='same-origin')) {
        reject(403,'A same-origin request is required.');
    }
    if ($path==='/api/setup' && $method==='GET') respond(['pending'=>!$installed]);
    if ($path==='/api/config' && $method==='GET') respond(brand($installed));
    if ($path==='/api/setup/verify' && $method==='POST') { bootstrapGuard(); respond(null,204); }
    if ($path==='/api/setup/database' && $method==='POST') {
        bootstrapGuard();
        if (!preflight()['ready']) reject(422,'Resolve the installation preflight checks.');
        try {
            $candidate=connection(jsonBody());
            $table=$candidate->query("SHOW TABLES LIKE 'installation'")->fetchColumn();
            if ($table && $candidate->query('SELECT 1 FROM installation WHERE id=1')->fetchColumn()) {
                reject(409,'This database already contains an ImageHost installation. Choose a different database for a new install.');
            }
        } catch (PDOException) {
            reject(422,'The database check failed. Confirm the hostname, port, database name, and credentials in your hosting control panel.');
        }
        respond(null,204);
    }
    if ($path==='/api/setup' && $method==='POST') {
        bootstrapGuard();
        if (!preflight()['ready']) reject(422,'Resolve the installation preflight checks.');
        [$form,$files]=formBody();
        $settings=json_decode(field($form['settings'] ?? null,16384,true),true,32,JSON_THROW_ON_ERROR);
        $owner=$settings['admin'] ?? [];
        $address=email($owner['email'] ?? null); $password=passwordDigest(passwordValue($owner['password'] ?? null));
        [$upload,$storage]=limits($settings['limits'] ?? []);
        $lock=fopen($private.'/installation.lock','c');
        if (!$lock || !flock($lock,LOCK_EX|LOCK_NB)) reject(409,'Installation is already in progress.');
        try {
            if (is_file($private.'/database.json')) {
                $db=connection(readConfig($private.'/database.json'));
                if (installation()) reject(409,'Initial setup is already complete.');
            }
            $details=$settings['database'] ?? [];
            try { $db=connection($details); }
            catch (PDOException) { reject(422,'Database connection failed.'); }
            $statements=explode(';',file_get_contents($private.'/schema.sql'));
            try {
                foreach ($statements as $statement) if (trim($statement)!=='') $db->exec($statement);
            } catch (PDOException) {
                reject(422,'ImageHost could not create its database tables. Check that the database user can create tables in this database.');
            }
            if (installation()) reject(409,'This database already contains an installation.');
            savePrivate($private.'/database.json',json_encode($details,JSON_THROW_ON_ERROR));
            atomic(function() use($settings,$files,$address,$password,$upload,$storage) {
                $branding=prepareBrand($settings,$files);
                $id=registerUser($address,$password,'admin');
                sql("INSERT INTO site_settings VALUES('cookie_scope',?)",json_encode($id));
                sql('INSERT INTO installation VALUES(1,?,?,?,1)',json_encode($branding,JSON_THROW_ON_ERROR),$upload,$storage);
                sql('INSERT INTO schema_migrations VALUES(1,?)',now());
            });
            $installed=installation();
        } finally { flock($lock,LOCK_UN); fclose($lock); }
        respond(brand($installed),201);
    }
    if (!$installed) {
        if (str_starts_with($path,'/api/')) reject(409,'Initial setup is required.');
        if ($path==='/software-notices' && in_array($method,['HEAD','GET'],true)) {
            htmlPage($pages[$path],brand(null),false);
        }
        if ($path!=='/setup') redirectTo('/setup');
        htmlPage($pages['/setup'],brand(null),false);
    }
    $scope=row("SELECT value FROM site_settings WHERE `key`='cookie_scope'");
    $sessionName='imagehost_session_'.str_replace('-','',json_decode($scope['value'],true,2,JSON_THROW_ON_ERROR));
    $cookie=$_COOKIE[$sessionName] ?? '';
    if (is_string($cookie) && preg_match('/^[a-f0-9]{64}$/D',$cookie)) {
        $sessionHash=hash('sha256',$cookie);
        $viewer=row("SELECT u.id,u.email,u.role,u.display_name AS displayName,u.appearance FROM users u
            JOIN sessions s ON s.user_id=u.id WHERE s.id=? AND s.expires>? AND u.status='active'",$sessionHash,now());
    }
    $site=siteOptions();
    if ($path==='/api/site' && $method==='GET') respond($site);
    if (preg_match('~^/branding-assets/([a-f0-9]{64})$~D',$path,$match)) {
        $asset=row('SELECT mime FROM branding_assets WHERE id=?',$match[1]);
        if (!$asset) reject(404,'Image not found.');
        choice($method,['GET','HEAD']);
        objectResponse($match[1],$asset['mime'],'public, max-age=31536000, immutable');
    }
    if ($path==='/favicon.ico' && $method==='GET') redirectTo(icon(brand($installed)));
    discordRoutes($path,$method);
    accountRoutes($path,$method);
    libraryRoutes($path,$method);
    workspaceRoutes($path,$method);
    if (str_starts_with($path,'/api/') || str_starts_with($path,'/images/')) reject(404,'Endpoint not found.');
    if (!in_array($method,['HEAD','GET'],true)) reject(405,'Method not allowed.');
    if ($path==='/setup' || ($path==='/register' && !$site['registration'])) redirectTo('/login');
    if ($path==='/' && ($viewer || !$site['landing'])) redirectTo($viewer ? '/dashboard' : '/login');
    if (($path==='/demo' && !$site['demo']) || (in_array($path,['/gallery','/galleries'],true) && !$site['galleries'])) reject(404,'Page not found.');
    if (array_key_exists($path,$pages) && !$viewer &&
        !in_array($path,['/','/login','/register','/activate','/demo','/gallery','/galleries','/software-notices'],true)) redirectTo('/login');
    if (!array_key_exists($path,$pages)) http_response_code(404);
    htmlPage($pages[$path] ?? 'Page not found',brand($installed),!$site['registration']);
} catch (HttpError $error) {
    if (str_starts_with($path,'/api/')) respond(['error'=>$error->getMessage()],$error->getCode());
    http_response_code($error->getCode());
    header('Content-Type: text/plain; charset=UTF-8');
    header('Cache-Control: no-store');
    echo $error->getMessage();
} catch (Throwable) {
    if (str_starts_with($path,'/api/')) respond(['error'=>'The server could not complete this request.'],500);
    http_response_code(500);
    header('Content-Type: text/plain; charset=UTF-8');
    echo 'The server could not complete this request.';
}
