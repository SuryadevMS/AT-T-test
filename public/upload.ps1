[CmdletBinding()]
param([Parameter(Position=0)][string]$FilePath)

$ErrorActionPreference = "Stop"
$ProjectId = "att-upload-test"
$Region = "asia-south1"
$MaxFileBytes = 100MB
$RequestEndpoint = "https://$Region-$ProjectId.cloudfunctions.net/createUploadRequest"
$StatusEndpoint = "https://$Region-$ProjectId.cloudfunctions.net/getUploadRequestStatus"

function Invoke-FirebaseCallable {
    param([string]$Uri, [hashtable]$Data)
    $body = @{ data = $Data } | ConvertTo-Json -Depth 10 -Compress
    $response = Invoke-RestMethod -Method Post -Uri $Uri -ContentType "application/json" -Body $body
    if ($response.error) { throw $response.error.message }
    if ($null -ne $response.result) { return $response.result }
    throw "Unexpected response from upload service."
}

try {
    Write-Host "`nATT File Upload" -ForegroundColor Cyan
    Write-Host "Approval is required before upload. Maximum file size: 100 MiB.`n"

    if (-not $FilePath) {
        $FilePath = Read-Host "Enter the full file path (you can drag a file into this window)"
    }
    $FilePath = $FilePath.Trim().Trim('"')
    if (-not (Test-Path -LiteralPath $FilePath -PathType Leaf)) { throw "File not found: $FilePath" }

    $file = Get-Item -LiteralPath $FilePath
    if ($file.Length -le 0) { throw "The selected file is empty." }
    if ($file.Length -gt $MaxFileBytes) {
        throw ("File exceeds 100 MiB. Selected size: {0:N2} MiB." -f ($file.Length / 1MB))
    }

    $contentType = "application/octet-stream"
    Write-Host ("File: {0} ({1:N2} MiB)" -f $file.Name, ($file.Length / 1MB))
    Write-Host "Submitting approval request..." -ForegroundColor Yellow

    $request = Invoke-FirebaseCallable -Uri $RequestEndpoint -Data @{
        fileName = $file.Name
        size = [long]$file.Length
        contentType = $contentType
    }
    $requestId = [string]$request.requestId
    $requestToken = [string]$request.requestToken
    if (-not $requestId -or -not $requestToken) { throw "Server did not return a valid request ID and token." }

    Write-Host "Request submitted. ID: $requestId" -ForegroundColor Green
    Write-Host "Waiting for owner approval. Keep this window open; requests expire after 30 minutes.`n"

    $deadline = (Get-Date).AddMinutes(30)
    $uploadStarted = $false

    while ((Get-Date) -lt $deadline) {
        $status = Invoke-FirebaseCallable -Uri $StatusEndpoint -Data @{
            requestId = $requestId
            requestToken = $requestToken
        }

        switch ([string]$status.status) {
            "pending" {
                Write-Host ("Still waiting... {0}" -f (Get-Date -Format "HH:mm:ss")) -ForegroundColor DarkGray
                Start-Sleep -Seconds 3
            }
            "rejected" { throw "Your upload request was rejected by the owner." }
            "expired" { throw "Your request expired. Please submit a new request." }
            "completed" {
                Write-Host "Upload complete. Thank you!" -ForegroundColor Green
                return
            }
            "approved" {
                if ($uploadStarted) { Start-Sleep -Seconds 3; continue }
                if (-not $status.uploadUrl -or -not $status.uploadFields) { throw "Approved, but upload details were missing." }

                $uploadStarted = $true
                Write-Host "Approved. Uploading to private Firebase Storage..." -ForegroundColor Green

                $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
                if (-not $curl) { throw "curl.exe was not found. Install or update Windows curl, then retry." }

                # Build arguments as a list: each form field is passed as one argument.
                # --form-string prevents field values beginning with @ or < being treated as files.
                $curlArgs = [System.Collections.Generic.List[string]]::new()
                $curlArgs.Add("--silent")
                $curlArgs.Add("--show-error")
                $curlArgs.Add("--fail")
                $curlArgs.Add("--output")
                $responseFile = Join-Path $env:TEMP ("att-upload-response-" + [guid]::NewGuid().ToString("N") + ".xml")
                $curlArgs.Add($responseFile)

                foreach ($property in $status.uploadFields.PSObject.Properties) {
                    $curlArgs.Add("--form-string")
                    $curlArgs.Add(([string]$property.Name) + "=" + [string]$property.Value)
                }

                # GCS POST policy requires the file form part to be last.
                $curlArgs.Add("--form")
                $curlArgs.Add("file=@" + $file.FullName + ";type=" + $contentType)
                $curlArgs.Add([string]$status.uploadUrl)

                & curl.exe @curlArgs
                $curlExit = $LASTEXITCODE
                if ($curlExit -ne 0) {
                    $details = ""
                    if (Test-Path -LiteralPath $responseFile) {
                        $details = Get-Content -LiteralPath $responseFile -Raw -ErrorAction SilentlyContinue
                        Remove-Item -LiteralPath $responseFile -Force -ErrorAction SilentlyContinue
                    }
                    throw "Storage upload failed (curl exit $curlExit). $details"
                }
                if (Test-Path -LiteralPath $responseFile) {
                    Remove-Item -LiteralPath $responseFile -Force -ErrorAction SilentlyContinue
                }

                Write-Host "File transferred. Waiting for Firebase to confirm completion..." -ForegroundColor Yellow
                Start-Sleep -Seconds 3
            }
            default { throw "Unexpected request status: $($status.status)" }
        }
    }
    throw "Timed out waiting for approval or upload completion."
}
catch {
    Write-Host "`nUPLOAD NOT COMPLETED: $($_.Exception.Message)" -ForegroundColor Red
    return
}
