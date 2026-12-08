<?php
// Retired: the supported payment flow is handled by authenticated Netlify functions.
http_response_code(410);
header('Content-Type: application/json');
echo json_encode(['error' => 'LEGACY_CHECKOUT_RETIRED']);
exit;
