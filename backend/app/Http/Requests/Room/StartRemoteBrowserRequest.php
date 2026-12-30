<?php

namespace App\Http\Requests\Room;

use App\Support\SafeMediaUrl;
use Illuminate\Foundation\Http\FormRequest;

class StartRemoteBrowserRequest extends FormRequest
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
            'url' => [
                'nullable',
                'string',
                'max:2048',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if ($value === null || $value === '') {
                        return;
                    }
                    if (! is_string($value)) {
                        $fail('Please enter a valid https:// URL.');

                        return;
                    }
                    $error = SafeMediaUrl::validatePublicHttpsUrl(trim($value));
                    if ($error !== null) {
                        $fail($error);
                    }
                },
            ],
            'quality' => ['sometimes', 'in:720p,1080p'],
        ];
    }
}
