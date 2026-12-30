<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Resend, Postmark, AWS, and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    'google' => [
        'client_id' => env('GOOGLE_CLIENT_ID'),
        'client_secret' => env('GOOGLE_CLIENT_SECRET'),
        'redirect' => env('GOOGLE_REDIRECT_URI'),
    ],

    'rtc' => [
        'turn' => [
            'urls' => array_values(array_filter(array_filter([
                env('TURN_URL'),
                env('TURN_URL_2'),
            ]))),
            'username' => env('TURN_USERNAME'),
            'credential' => env('TURN_CREDENTIAL'),
        ],
    ],

    'livekit' => [
        'url' => env('LIVEKIT_URL', 'ws://livekit:7880'),
        'http_url' => env('LIVEKIT_HTTP_URL', 'http://livekit:7880'),
        'public_url' => env('LIVEKIT_PUBLIC_URL', ''),
        'api_key' => env('LIVEKIT_API_KEY', ''),
        'api_secret' => env('LIVEKIT_API_SECRET', ''),
    ],

    'remote_browser' => [
        'enabled' => filter_var(env('REMOTE_BROWSER_ENABLED', false), FILTER_VALIDATE_BOOLEAN),
        'url' => env('REMOTE_BROWSER_URL', 'http://remote-browser:4000'),
        'secret' => env('REMOTE_BROWSER_SECRET', ''),
    ],

];
