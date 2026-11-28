package msg

const (
	ErrConfig   = "E-CFG-001"
	ErrGateway  = "E-GW-001"
	ErrPairing  = "E-PAIR-001"
	ErrCapture  = "E-CAP-001"
	ErrAppStart = "E-APP-001"
)

var messages = map[string]string{
	ErrConfig:   "本地配置无法读取",
	ErrGateway:  "局域网服务无法启动",
	ErrPairing:  "连接码不正确或已过期",
	ErrCapture:  "暂时无法读取屏幕",
	ErrAppStart: "AskShot 无法启动",
}

func Text(code string) string {
	return messages[code]
}
