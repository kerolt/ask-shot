package shell

import "testing"

func TestWailsAcceleratorTranslatesPersistedSpelling(t *testing.T) {
	cases := map[string]string{
		"Control+Alt+X":                  "Ctrl+Alt+X",
		"Command+Shift+3":                "Cmd+Shift+3",
		"CommandOrControl+Option+PageUp": "CmdOrCtrl+Alt+Page Up",
		"Control+PageDown":               "Ctrl+Page Down",
		"Control+Plus":                   "Ctrl+Plus",
	}
	for input, want := range cases {
		if got := wailsAccelerator(input); got != want {
			t.Errorf("wailsAccelerator(%q) = %q, want %q", input, got, want)
		}
	}
}
