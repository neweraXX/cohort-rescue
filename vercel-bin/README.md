`flagsmith` is the official Flagsmith CLI **v2.0.0**, Linux **amd64**.

Source: https://github.com/Flagsmith/flagsmith-cli/releases/tag/v2.0.0

Downloaded from `flagsmith_2.0.0_linux_amd64.tar.gz`; verified against the
release's `checksums.txt` by `infra/get-cli.sh` before extraction. Reproduce
inside Docker with:

```sh
bash infra/get-cli.sh --arch amd64 --out vercel-bin/flagsmith
```

Keep the binary in the same commit as the Vercel entry point. Deployment uses
this file directly and never downloads an executable during build or startup.
