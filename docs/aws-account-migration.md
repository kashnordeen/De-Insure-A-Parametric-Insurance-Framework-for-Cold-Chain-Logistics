# Replacement AWS account

The old account is blocked. Its endpoint is no longer a backend fallback. The user confirmed the replacement account is ready; console sign-in and actual resource provisioning remain required. The available AWS plugin does not manage IoT certificates or policies, so use the account's AWS IoT console. Mumbai (`ap-south-1`) is the prepared region; select the intended region consistently before creating anything.

## Provision narrowly

1. In the replacement account, obtain its account ID and IoT ATS data endpoint from IoT Core. Confirm the account and region in the console.
2. Generate the two exact-scope policy documents locally:

   ```powershell
   .\.venv\Scripts\python.exe cloud\aws_iot_policies.py --account YOUR_12_DIGIT_ACCOUNT_ID --region ap-south-1
   ```

   This only writes local plans under ignored `.local-appdata/aws-migration/policies/`. It does not contact AWS, create credentials, or grant permissions.

3. Create separate fresh X.509 certificate/key pairs for the ESP32 publisher and backend subscriber. Attach only the corresponding policy. The device connects as `ESP32_DeInsure_001`, publishes only `deinsure/telemetry`; the backend connects as `DeInsure_Oracle_Listener`, subscribes/receives only that topic. Do not reuse one private key for both identities or give either `iot:*`/wildcard resources.
4. Keep downloaded private keys outside Git and out of chat. Use a private ignored folder for the backend with these filenames: `AmazonRootCA1.pem`, `certificate.pem.crt`, `private.pem.key`. Verify each certificate matches its private key, is active, unexpired, and has its intended policy. Use Amazon's public Root CA from the official trust repository.
5. Set the backend process configuration locally, using the actual new endpoint:

   ```powershell
   $env:AWS_IOT_ENDPOINT='YOUR_NEW_ATS_ENDPOINT'
   $env:DEINSURE_CERT_DIR='ABSOLUTE_PATH_TO_PRIVATE_BACKEND_CERT_DIRECTORY'
   $env:AWS_IOT_CLIENT_ID='DeInsure_Oracle_Listener'
   $env:AWS_IOT_TOPIC='deinsure/telemetry'
   .\.venv\Scripts\python.exe run_all.py
   ```

   No AWS IAM access key belongs in the dashboard or any `VITE_` variable. The backend uses certificate authentication. Missing endpoint/certificates leaves the read API available with `CONFIGURATION_REQUIRED`; it does not fall back to the old account.

6. Update only the AWS endpoint, root CA, publisher certificate, and publisher private key in the ignored `device/src/secrets.h` (and the separate firmware variant if used). Preserve the verified device-signing key and saved Wi-Fi settings unless explicitly rotating them. Build the reviewed firmware, preserve a current recovery image, identify the board/port, and upload the exact checked image. Do not flash the teammate archive firmware.
7. Verify both MQTT clients connect and the backend actually accepts newly signed packets. Check `/health`, `/telemetry`, SQLite sample counts, and `/decision`; a TLS handshake alone is insufficient. Repeat the local active-policy demonstration using actual device evidence. The 28 November complete reflash is verified, but still contains the prior AWS provisioning. A new-credential upload remains required. Keep the USB mode available for the Monday demo if network/cloud access fails; the repaired USB backend initializes an unset device clock without Wi-Fi/NTP.

New certificates do not revoke exposed credentials in the old account. The owner must revoke/rotate any private keys previously shared in the ZIP or committed to history before external use. Keep public-network settlement disabled; only the local test chain is supported by the automatic oracle.

References: [AWS publish/subscribe policy examples](https://docs.aws.amazon.com/iot/latest/developerguide/pub-sub-policy.html), [AWS IoT X.509 certificates](https://docs.aws.amazon.com/iot/latest/developerguide/x509-client-certs.html), [Amazon Trust Services repository](https://www.amazontrust.com/repository/).
