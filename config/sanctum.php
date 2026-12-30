<?php

return [
    'stateful' => [
        'sanctum/csrf-cookie',
    ],
    'api' => true,
    'guard' => 'api',
    'force_https' => env('SANCTUM_FORCE_HTTPS', false),
    'session_domain' => env('SESSION_DOMAIN', null),
    'cookie' => env('SANCTUM_COOKIE', 'XSRF-TOKEN'),
    'expires' => env('SANCTUM_EXPIRES_AT', null),
    'validates_state' => env('SANCTUM_VALIDATES_STATE', true),
];