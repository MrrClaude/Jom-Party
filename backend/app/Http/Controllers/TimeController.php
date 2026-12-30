<?php

namespace App\Http\Controllers;

class TimeController extends ApiController
{
    public function show()
    {
        $timeMs = round(microtime(true) * 1000);

        return $this->success([
            'server_time_ms' => $timeMs,
        ]);
    }
}
