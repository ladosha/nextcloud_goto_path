# Publishing to the Nextcloud app store

Based on the Nextcloud [publishing guide](https://docs.nextcloud.com/server/stable/developer_manual/app_publishing_maintenance/index.html)
and the [app store developer guide](https://nextcloudappstore.readthedocs.io/en/latest/developer.html).
Use Git Bash on Windows.

## Once: certificate and registration

1. Create the key and the certificate request. Back up `goto_path.key` and never commit it:
   if it is lost, a new certificate is needed and re-registering with a different key deletes all published releases.

   ```bash
   mkdir -p ~/.nextcloud/certificates && cd ~/.nextcloud/certificates
   MSYS_NO_PATHCONV=1 openssl req -nodes -newkey rsa:4096 -keyout goto_path.key -out goto_path.csr -subj "/CN=goto_path"
   ```
2. Open a pull request with `goto_path.csr` at [nextcloud/app-certificate-requests](https://github.com/nextcloud/app-certificate-requests)
   (your GitHub profile must show an email address). Save the returned certificate as `~/.nextcloud/certificates/goto_path.crt`.
3. Register the app at <https://apps.nextcloud.com/developer/apps/new> with the certificate and this signature:

   ```bash
   echo -n "goto_path" | openssl dgst -sha512 -sign ~/.nextcloud/certificates/goto_path.key | openssl base64
   ```
4. For automated releases, create a GitHub environment named `release` with the secrets `APP_PRIVATE_KEY` (key file),
   `APP_PUBLIC_CRT` (certificate file) and `APPSTORE_TOKEN` (from <https://apps.nextcloud.com/account/token>).

## Every release

1. Run the tests on the oldest and newest supported Nextcloud.
2. Set the new version in `goto_path/appinfo/info.xml` (and `max-version`: at most the latest Nextcloud release + 1)
   and add a `## X.Y.Z - YYYY-MM-DD` entry to `CHANGELOG.md`. Commit and push.
3. Publish a GitHub release with the tag `vX.Y.Z`. The *Publish to the app store* workflow builds, signs and uploads it.

Manually instead of step 3:

```bash
bash scripts/build_release.sh --key ~/.nextcloud/certificates/goto_path.key --cert ~/.nextcloud/certificates/goto_path.crt
# Attach build/goto_path.tar.gz to the GitHub release (do not rebuild afterwards), then compute its signature:
openssl dgst -sha512 -sign ~/.nextcloud/certificates/goto_path.key build/goto_path.tar.gz | openssl base64
```

Enter the download URL and the signature at <https://apps.nextcloud.com/developer/apps/releases/new>.
