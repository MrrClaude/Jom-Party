<?php

namespace App\Http\Requests\Room;

use Illuminate\Foundation\Http\FormRequest;

class JoinRoomRequest extends FormRequest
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
            'code' => ['required_without:public_id', 'nullable', 'string', 'max:80'],
            'public_id' => ['required_without:code', 'nullable', 'string', 'max:80'],
        ];
    }
}
