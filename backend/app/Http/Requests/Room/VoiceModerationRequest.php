<?php

namespace App\Http\Requests\Room;

use Illuminate\Foundation\Http\FormRequest;

class VoiceModerationRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'blocked' => ['required', 'boolean'],
        ];
    }
}
