<?php

namespace App\Http\Requests\Room;

use Illuminate\Foundation\Http\FormRequest;

class ScreenShareSignalRequest extends FormRequest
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
            'to' => ['required', 'integer'],
            'type' => ['required', 'in:offer,answer,ice'],
            'data' => ['required', 'array'],
        ];
    }
}
