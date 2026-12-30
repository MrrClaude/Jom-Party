<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use App\Models\Report;

class ReportController extends Controller
{
    public function store(Request $request)
    {
        $validated = $request->validate([
            'room_id' => ['required', 'exists:rooms,id'],
            'reason' => ['required', 'string'],
        ]);

        $report = Report::create([
            'reporter_id' => Auth::id(),
            'room_id' => $validated['room_id'],
            'reason' => $validated['reason'],
            'status' => 'open',
        ]);

        return response()->json($report, 201);
    }
}