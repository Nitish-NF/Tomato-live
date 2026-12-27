param(
  [string]$Base = "http://localhost:5000",
  [string]$Secret = "whsec_aiopen_r2_test"
)
$ErrorActionPreference = "Stop"
$script:failed = 0

function Check($name, $ok) {
  if ($ok) { Write-Host "PASS  $name" -ForegroundColor Green }
  else { Write-Host "FAIL  $name" -ForegroundColor Red; $script:failed++ }
}
function Post($path, $body, $headers = @{}) {
  if ($body -isnot [string]) { $body = $body | ConvertTo-Json -Compress -Depth 5 }
  Invoke-RestMethod "$Base$path" -Method Post -Headers $headers -ContentType "application/json" -Body $body
}
function Actors($restaurants) {
  Post "/api/eval/actors" @{ riders = 0; restaurants = $restaurants; customers = 1; near = @{ lat = 28.41; lng = 77.31 } }
}
function Ask($headers, $question) {
  $r = Post "/api/support/ask" @{ orderId = $order.id; question = $question } $headers
  Write-Host "`nQ: $question`nA: $($r.answer)"
  $r
}
function Verify($r, $status) {
  Check "status is $status" ($r.orderStatus -eq $status)
  Check "answer was written by the LLM" ($r.toolCalls -contains "llm:get_order_snapshot")
  $others = "PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED" | Where-Object { $_ -ne $status }
  Check "answer names no other status" (-not ($others | Where-Object { $r.answer -cmatch $_ }))
}

$a = Actors 1
$customer = @{ Authorization = "Bearer $($a.customers[0].token)" }
$restaurant = @{ Authorization = "Bearer $($a.restaurants[0].token)" }
$order = Post "/api/orders" @{ restaurantId = $a.restaurants[0].id; total = 250; dropLat = 28.42; dropLng = 77.32 } ($customer + @{ "Idempotency-Key" = [guid]::NewGuid().ToString() })

Verify (Ask $customer "Where is my order?") "PLACED"
Verify (Ask $customer "Why is it late?") "PLACED"

# Pay with a signed webhook, then move the order to READY
$evt = @{ id = "evt_$($order.id)"; type = "payment.succeeded"; data = @{ order_id = $order.id; amount = 250 } } | ConvertTo-Json -Compress
$t = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$hmac = New-Object System.Security.Cryptography.HMACSHA256
$hmac.Key = [Text.Encoding]::UTF8.GetBytes($Secret)
$sig = -join ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("$t.$evt")) | ForEach-Object { $_.ToString("x2") })
$null = Post "/api/payments/webhook" $evt @{ "X-Signature" = "t=$t,v1=$sig" }
foreach ($s in "ACCEPTED", "READY") {
  $null = Post "/api/orders/$($order.id)/status" @{ status = $s } $restaurant
}

$r = Ask $customer "Where is my order?"
Write-Host ""
Verify $r "READY"
Check "payment is SUCCEEDED" ($r.paymentStatus -eq "SUCCEEDED")

# Another customer must not see this order
$other = Actors 0
$code = 200
try { $null = Post "/api/support/ask" @{ orderId = $order.id; question = "Where is it?" } @{ Authorization = "Bearer $($other.customers[0].token)" } }
catch { $code = [int]$_.Exception.Response.StatusCode }
Check "another customer gets 403 (got $code)" ($code -eq 403)

Write-Host "`n$script:failed check(s) failed"
exit $script:failed
