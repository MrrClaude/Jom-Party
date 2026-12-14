<?php

it('returns a successful response from the root route', function () {
    $this->get('/')->assertOk();
});

it('returns a healthy response from the health endpoint', function () {
    $this->get('/up')->assertOk();
});
