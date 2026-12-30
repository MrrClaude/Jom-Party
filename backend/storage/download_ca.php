<?php
$url = 'https://curl.se/ca/cacert.pem';
$c = curl_init($url);
curl_setopt($c, CURLOPT_RETURNTRANSFER, true);
curl_setopt($c, CURLOPT_TIMEOUT, 30);
curl_setopt($c, CURLOPT_FOLLOWLOCATION, true);
$body = curl_exec($c);
$code = curl_getinfo($c, CURLINFO_HTTP_CODE);
$err = curl_error($c);
curl_close($c);
echo "http_code={$code} len=" . strlen((string) $body) . PHP_EOL;
echo "error={$err}" . PHP_EOL;
if ($body && strlen($body) > 10000) {
    file_put_contents(__DIR__ . '/../cacert.download', $body);
    echo "saved to " . __DIR__ . '/../cacert.download' . PHP_EOL;
}