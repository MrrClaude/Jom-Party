<?php

namespace Database\Factories;

use App\Models\Room;
use Illuminate\Database\Eloquent\Factories\Factory;

class RoomFactory extends Factory
{
    protected $model = Room::class;

    public function definition(): array
    {
        return [
            'title' => fake()->sentence(3),
            'code' => strtoupper(fake()->unique()->regexify('[A-Z0-9]{8}')),
            'host_id' => null,
            'is_locked' => false,
            'closed_at' => null,
        ];
    }
}
