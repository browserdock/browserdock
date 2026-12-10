# Isolation

By default a session's browser runs as a normal process on the machine running browserdock. Container isolation runs each session's browser in its own Docker container instead, with no access to the host's files or desktop.

```bash
browserdock install --container                 # optional: build the image ahead of time
browserdock start --isolation container
browserdock serve --isolation container         # the default for every session
```

- The image (`browserdock-chromium:<playwright-version>-cdp`) is built on first use from the official Playwright image. Chromium inside it exposes CDP on a port published only to `127.0.0.1`.
- Each container gets 2 GB of memory and 2 CPUs by default (`BROWSERDOCK_CONTAINER_MEMORY`, `BROWSERDOCK_CONTAINER_CPUS`, or the session's memory limit), runs with `no-new-privileges`, and is removed when the session stops.
- Persistent profiles work: cookies and storage are saved when the session stops and restored when it starts.
- Live view, recording, network rules, uploads, downloads, proxies, locale/timezone, extensions and external CDP/Selenium clients all work the same.
- The browser presents as Linux, matching its real platform.
- `browserdock cleanup` removes containers left behind by a crash.

## Stronger isolation

On macOS and Windows, Docker runs containers inside a Linux VM, so container sessions are already behind a VM boundary. On Linux you can use a VM-grade runtime:

```bash
browserdock serve --isolation container --container-runtime runsc          # gVisor
browserdock serve --isolation container --container-runtime kata-runtime   # Kata Containers
```

These runtimes are passed straight to `docker run --runtime`; browserdock's test suite does not exercise them yet.
