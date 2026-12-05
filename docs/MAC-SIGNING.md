# Signing the Mac app

Najwa AI Plus keeps the key that protects your API keys and sync passphrase in
the macOS keychain, as "Najwa AI Plus Safe Storage". The keychain only gives
that key to the app that made it, and it recognises the app by its signature.

Without a fixed certificate, each Mac build is signed ad hoc and looks like a
different app. After every update macOS then asks:

> Najwa AI Plus wants to use your confidential information stored in
> "Najwa AI Plus Safe Storage" in your keychain.

With the builds signed by the same certificate every time, you answer that once
with your Mac password and **Always Allow**, and later updates don't ask again.

The certificate is self-signed: free, no Apple Developer account. It doesn't
change what macOS shows when you first open a downloaded app (the install
script and the app's updater already take care of that).

## Make the certificate (once)

In Terminal on a Mac, in an empty folder. Use `/usr/bin/openssl` (the one that
comes with macOS): its `.p12` files are the kind `security import` reads.

```bash
cat > plus-sign.cnf <<'EOF'
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = Najwa AI Plus Signing
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 7300 -config plus-sign.cnf \
  -keyout plus-sign.key -out plus-sign.crt
/usr/bin/openssl pkcs12 -export -inkey plus-sign.key -in plus-sign.crt \
  -name "Najwa AI Plus Signing" -out plus-sign.p12
```

The last command asks for a password for the `.p12`: choose a long one.

## Add it to the repository (once)

GitHub → bandar-altariqi/najwa-ai-plus → Settings → Secrets and variables →
Actions → New repository secret:

| Name | Value |
| --- | --- |
| `MAC_SIGN_P12` | the output of `base64 -i plus-sign.p12` (`base64 -i plus-sign.p12 \| pbcopy` copies it) |
| `MAC_SIGN_PASSWORD` | the `.p12` password |

Then keep `plus-sign.p12` and its password somewhere safe (a password
manager), and delete the other files. Never commit any of them.

## After that

The next Build installers run signs the Mac app with it: the "Mac signing
certificate" step no longer warns, and the log of the electron-builder step
says `mac-sign: Najwa AI Plus.app signed with …`. The first update to a signed
build asks for the keychain password one last time; answer **Always Allow**.

If the certificate is ever lost or replaced, make a new one the same way: the
first update after that asks once more.
