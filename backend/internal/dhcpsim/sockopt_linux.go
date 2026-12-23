package dhcpsim

import "syscall"

func controlFor(iface string) func(network, address string, c syscall.RawConn) error {
	return func(network, address string, c syscall.RawConn) error {
		var opErr error
		err := c.Control(func(fd uintptr) {
			opErr = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, syscall.SO_REUSEADDR, 1)
			// Binding the device sends 255.255.255.255 out of the chosen interface.
			// It needs root, which port 68 requires anyway; failure keeps the default route.
			if opErr == nil && iface != "" && network == "udp4" {
				_ = syscall.BindToDevice(int(fd), iface)
			}
		})
		if err != nil {
			return err
		}
		return opErr
	}
}
