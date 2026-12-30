<?php

namespace App\Http\Requests\Room;

use App\Support\SafeMediaUrl;
use Illuminate\Foundation\Http\FormRequest;

class PlaybackUpdateRequest extends FormRequest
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
            'action' => ['required', 'in:play,pause,seek,rate,change_source'],
            'position_ms' => ['nullable', 'required_if:action,seek', 'integer', 'min:0'],
            'rate' => ['sometimes', 'required_if:action,rate', 'numeric', 'between:0.5,2.0'],
            'source_url' => [
                'required_if:action,change_source',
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
            'auto_play' => ['sometimes', 'boolean'],
            'expected_version' => ['sometimes', 'required', 'integer', 'min:1'],
        ];
    }
}
