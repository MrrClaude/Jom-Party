<?php

namespace App\Http\Requests\Room;

use App\Support\SafeMediaUrl;
use Illuminate\Foundation\Http\FormRequest;

class StoreRoomRequest extends FormRequest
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
            'title' => ['required', 'string', 'max:255'],
            'source_url' => [
                'required',
                'url',
                'starts_with:https://',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if (! is_string($value)) {
                        return;
                    }

                    $error = SafeMediaUrl::validatePublicHttpsUrl($value);
                    if ($error !== null) {
                        $fail($error);
                    }
                },
            ],
            'provider' => ['required', 'in:'.implode(',', SafeMediaUrl::PROVIDERS)],
        ];
    }
}
