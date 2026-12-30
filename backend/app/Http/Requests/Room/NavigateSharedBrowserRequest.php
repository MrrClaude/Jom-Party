<?php

namespace App\Http\Requests\Room;

use App\Support\SafeMediaUrl;
use Illuminate\Foundation\Http\FormRequest;

class NavigateSharedBrowserRequest extends FormRequest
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
            'action' => ['required', 'in:goto,back,forward'],
            'url' => [
                'nullable',
                'required_if:action,goto',
                'string',
                'max:2048',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if ($this->input('action') !== 'goto') {
                        return;
                    }

                    if (! is_string($value) || trim($value) === '') {
                        $fail('Please enter a valid https:// URL.');

                        return;
                    }

                    $error = SafeMediaUrl::validatePublicHttpsUrl(trim($value));
                    if ($error !== null) {
                        $fail($error);
                    }
                },
            ],
        ];
    }
}
