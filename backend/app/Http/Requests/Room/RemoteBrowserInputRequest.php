<?php

namespace App\Http\Requests\Room;

use App\Support\SafeMediaUrl;
use Illuminate\Foundation\Http\FormRequest;

class RemoteBrowserInputRequest extends FormRequest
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
            'type' => ['required', 'in:click,dblclick,move,scroll,key,type,navigate'],
            'nx' => ['nullable', 'numeric', 'between:0,1'],
            'ny' => ['nullable', 'numeric', 'between:0,1'],
            'deltaX' => ['nullable', 'numeric', 'between:-1200,1200'],
            'deltaY' => ['nullable', 'numeric', 'between:-1200,1200'],
            'key' => ['nullable', 'string', 'max:32'],
            'text' => ['nullable', 'string', 'max:200'],
            'action' => ['nullable', 'in:goto,back,forward,reload'],
            'url' => [
                'nullable',
                'string',
                'max:2048',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if ($this->input('type') !== 'navigate' || $this->input('action', 'goto') !== 'goto') {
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
