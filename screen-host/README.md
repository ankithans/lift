# Screen host

Runs on the machine a display screen's monitor is plugged into. It follows the screen's remote
(web, native app or MCP `control_screen`) and sets the monitor's backlight over HDMI DDC/CI with
`ddcutil`, then reports the monitor's level back so the remote shows it. Without a host, the
screen page dims itself in software instead.

On a Raspberry Pi (the user needs the `i2c` group and the `i2c-dev` module; `ddcutil getvcp 10`
must work without sudo):

```sh
rsync -a screen-host/ pi:lift-screen-host/ && ssh pi 'cd lift-screen-host && npm install --omit=dev'
ssh pi 'echo LIFT_CONVEX_URL=https://<deployment>.convex.cloud > ~/.config/lift-screen-host.env'
ssh pi 'mkdir -p ~/.config/systemd/user && cp lift-screen-host/lift-screen-host.service ~/.config/systemd/user/ \
  && systemctl --user enable --now lift-screen-host && sudo loginctl enable-linger $USER'
```

The link is read from `~/.config/rpi-display-default-url` (what the kiosk opens) unless
`LIFT_SCREEN_URL` is set. The kiosk opens it with `?host=1`, which marks its browser as the one on
this monitor: that page leaves dimming to the host while the host reports, and any other browser on
the same link (a tablet) still dims itself. On the Pi, add the marker once (it keeps any other query):

```sh
sed -i -E '/[?&]host=1/!{/[?]/!{s/$/?host=1/;b};s/$/\&host=1/}' ~/.config/rpi-display-default-url
```
