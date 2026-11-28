package shell

import (
	"errors"
	"os/exec"
	"runtime"
)

func copyText(text string) error {
	switch runtime.GOOS {
	case "darwin":
		command := exec.Command("pbcopy")
		input, err := command.StdinPipe()
		if err != nil {
			return err
		}
		if err := command.Start(); err != nil {
			return err
		}
		if _, err := input.Write([]byte(text)); err != nil {
			return err
		}
		if err := input.Close(); err != nil {
			return err
		}
		return command.Wait()
	case "windows":
		command := exec.Command("powershell", "-NoProfile", "-Command", "Set-Clipboard")
		input, err := command.StdinPipe()
		if err != nil {
			return err
		}
		if err := command.Start(); err != nil {
			return err
		}
		if _, err := input.Write([]byte(text)); err != nil {
			return err
		}
		if err := input.Close(); err != nil {
			return err
		}
		return command.Wait()
	default:
		return errors.New("当前平台暂不支持剪贴板")
	}
}

func openExternal(url string) error {
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", url).Run()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Run()
	default:
		return errors.New("当前平台暂不支持打开浏览器")
	}
}

func openScreenPermissionSettings() error {
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture").Run()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", "ms-settings:privacy").Run()
	default:
		return errors.New("当前平台暂不支持打开屏幕权限设置")
	}
}
