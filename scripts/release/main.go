// Command release stages, zips and verifies AskShot release artifacts without
// requiring a Node runtime. Version authority is build/config.yml; the Makefile
// passes that value in so no second hard-coded version exists.
package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
)

const (
	productName        = "AskShot"
	bundleIdentifier   = "com.askshot.desktop"
	productCompany     = "AskShot contributors"
	minMacOSVersion    = "12.0.0"
	requiredExecutable = "AskShot"
)

var requiredLicenses = []string{"LICENSE", "NOTICE"}

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	if len(args) == 0 {
		fmt.Fprintln(os.Stderr, "usage: release <stage|zip|verify|checksums|wininfo> [flags]")
		return 2
	}
	var err error
	switch args[0] {
	case "stage":
		err = stageCommand(args[1:])
	case "zip":
		err = zipCommand(args[1:])
	case "verify":
		err = verifyCommand(args[1:])
	case "checksums":
		err = checksumCommand(args[1:])
	case "wininfo":
		err = winInfoCommand(args[1:])
	default:
		err = fmt.Errorf("unknown command %q", args[0])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "release:", err)
		return 1
	}
	return 0
}

type stageOptions struct {
	GOOS     string
	Arch     string
	Out      string
	Binary   string
	Version  string
	Icon     string
	Licenses string
	Plist    string
}

func stageCommand(args []string) error {
	flags := flag.NewFlagSet("stage", flag.ContinueOnError)
	opts := stageOptions{}
	flags.StringVar(&opts.GOOS, "os", runtime.GOOS, "target platform")
	flags.StringVar(&opts.Arch, "arch", runtime.GOARCH, "target architecture")
	flags.StringVar(&opts.Out, "out", "build/dist", "output directory")
	flags.StringVar(&opts.Binary, "binary", "build/bin/AskShot", "compiled binary")
	flags.StringVar(&opts.Version, "version", "", "product version (from build/config.yml)")
	flags.StringVar(&opts.Icon, "icon", "build/darwin/icons.icns", "macOS icon")
	flags.StringVar(&opts.Licenses, "licenses", ".", "directory containing the license files")
	flags.StringVar(&opts.Plist, "plist", "build/darwin/Info.plist", "macOS Info.plist template")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if opts.Version == "" {
		return errors.New("-version is required")
	}
	target, err := stage(opts)
	if err != nil {
		return err
	}
	fmt.Println(target)
	return nil
}

func stage(opts stageOptions) (string, error) {
	if err := os.MkdirAll(opts.Out, 0o755); err != nil {
		return "", err
	}
	switch opts.GOOS {
	case "darwin":
		return stageDarwin(opts)
	case "windows":
		return stageWindows(opts)
	default:
		return "", fmt.Errorf("unsupported staging platform %q", opts.GOOS)
	}
}

func stageDarwin(opts stageOptions) (string, error) {
	bundle := filepath.Join(opts.Out, productName+".app")
	if err := os.RemoveAll(bundle); err != nil {
		return "", err
	}
	macOS := filepath.Join(bundle, "Contents", "MacOS")
	resources := filepath.Join(bundle, "Contents", "Resources")
	if err := os.MkdirAll(macOS, 0o755); err != nil {
		return "", err
	}
	if err := os.MkdirAll(resources, 0o755); err != nil {
		return "", err
	}
	if err := copyFile(opts.Binary, filepath.Join(macOS, requiredExecutable), 0o755); err != nil {
		return "", err
	}
	plist, err := renderPlist(opts.Plist, opts.Version)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(bundle, "Contents", "Info.plist"), []byte(plist), 0o644); err != nil {
		return "", err
	}
	if _, err := os.Stat(opts.Icon); err == nil {
		if err := copyFile(opts.Icon, filepath.Join(resources, "icons.icns"), 0o644); err != nil {
			return "", err
		}
	}
	if err := copyLicenses(opts.Licenses, resources); err != nil {
		return "", err
	}
	return bundle, nil
}

func stageWindows(opts stageOptions) (string, error) {
	directory := filepath.Join(opts.Out, productName)
	if err := os.RemoveAll(directory); err != nil {
		return "", err
	}
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return "", err
	}
	binary := opts.Binary
	if !strings.HasSuffix(strings.ToLower(binary), ".exe") {
		binary += ".exe"
	}
	if err := copyFile(binary, filepath.Join(directory, requiredExecutable+".exe"), 0o755); err != nil {
		return "", err
	}
	if err := copyLicenses(opts.Licenses, directory); err != nil {
		return "", err
	}
	return directory, nil
}

func copyLicenses(source, directory string) error {
	for _, name := range requiredLicenses {
		if err := copyFile(filepath.Join(source, name), filepath.Join(directory, name), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func copyFile(source, target string, mode os.FileMode) error {
	input, err := os.Open(source)
	if err != nil {
		return fmt.Errorf("open %s: %w", source, err)
	}
	defer input.Close()
	output, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return fmt.Errorf("create %s: %w", target, err)
	}
	_, copyErr := io.Copy(output, input)
	closeErr := output.Close()
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}

// renderPlist reuses the checked-in Wails Info.plist and substitutes the
// version from build/config.yml. Missing templates fall back to the built-in
// layout so staging still works in isolated tests.
func renderPlist(templatePath, version string) (string, error) {
	data, err := os.ReadFile(templatePath)
	if err != nil {
		if os.IsNotExist(err) {
			return infoPlist(version), nil
		}
		return "", err
	}
	text := string(data)
	updated := plistValuePattern.ReplaceAllString(text, "${1}"+version+"${2}")
	if updated == text {
		return infoPlist(version), nil
	}
	return updated, nil
}

// infoPlist keeps the bundle metadata in one place while the version comes from
// build/config.yml.
func infoPlist(version string) string {
	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
    <dict>
        <key>CFBundlePackageType</key>
        <string>APPL</string>
        <key>CFBundleName</key>
        <string>%s</string>
        <key>CFBundleDisplayName</key>
        <string>%s</string>
        <key>CFBundleExecutable</key>
        <string>%s</string>
        <key>CFBundleIdentifier</key>
        <string>%s</string>
        <key>CFBundleVersion</key>
        <string>%s</string>
        <key>CFBundleShortVersionString</key>
        <string>%s</string>
        <key>CFBundleGetInfoString</key>
        <string>Wails v3 desktop companion</string>
        <key>CFBundleIconFile</key>
        <string>icons</string>
        <key>LSMinimumSystemVersion</key>
        <string>%s</string>
        <key>NSHighResolutionCapable</key>
        <true/>
        <key>NSHumanReadableCopyright</key>
        <string>%s</string>
    </dict>
</plist>
`, productName, productName, requiredExecutable, bundleIdentifier, version, version, minMacOSVersion, productCompany)
}

type zipOptions struct {
	Source string
	Out    string
}

func zipCommand(args []string) error {
	flags := flag.NewFlagSet("zip", flag.ContinueOnError)
	opts := zipOptions{}
	flags.StringVar(&opts.Source, "src", "", "directory to archive")
	flags.StringVar(&opts.Out, "out", "", "zip file to create")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if opts.Source == "" || opts.Out == "" {
		return errors.New("-src and -out are required")
	}
	return zipDirectory(opts.Source, opts.Out)
}

func zipDirectory(source, target string) error {
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	temporary := target + ".tmp"
	file, err := os.Create(temporary)
	if err != nil {
		return err
	}
	writer := zip.NewWriter(file)
	root := filepath.Base(filepath.Clean(source))
	walkErr := filepath.Walk(source, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		if info.IsDir() {
			return nil
		}
		name := filepath.ToSlash(filepath.Join(root, relative))
		header, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		header.Name = name
		header.Method = zip.Deflate
		entry, err := writer.CreateHeader(header)
		if err != nil {
			return err
		}
		input, err := os.Open(path)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(entry, input)
		closeErr := input.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	})
	if walkErr != nil {
		_ = writer.Close()
		_ = file.Close()
		_ = os.Remove(temporary)
		return walkErr
	}
	if err := writer.Close(); err != nil {
		_ = file.Close()
		_ = os.Remove(temporary)
		return err
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	return os.Rename(temporary, target)
}

type verifyOptions struct {
	Path    string
	Zip     string
	Version string
}

type verifyReport struct {
	Path       string   `json:"path"`
	Zip        string   `json:"zip,omitempty"`
	Version    string   `json:"version,omitempty"`
	Executable bool     `json:"executable"`
	Licenses   []string `json:"licenses"`
}

func verifyCommand(args []string) error {
	flags := flag.NewFlagSet("verify", flag.ContinueOnError)
	opts := verifyOptions{}
	flags.StringVar(&opts.Path, "path", "", "staged app bundle or directory")
	flags.StringVar(&opts.Zip, "zip", "", "optional zip to verify")
	flags.StringVar(&opts.Version, "version", "", "expected version")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if opts.Path == "" {
		return errors.New("-path is required")
	}
	report, err := verify(opts)
	if err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return err
	}
	fmt.Println(string(encoded))
	return nil
}

func verify(opts verifyOptions) (verifyReport, error) {
	report := verifyReport{Path: opts.Path, Zip: opts.Zip, Licenses: []string{}}
	info, err := os.Stat(opts.Path)
	if err != nil {
		return report, err
	}
	if !info.IsDir() {
		return report, fmt.Errorf("%s is not a directory", opts.Path)
	}
	contents := opts.Path
	if strings.HasSuffix(opts.Path, ".app") {
		contents = filepath.Join(opts.Path, "Contents", "Resources")
		executable := filepath.Join(opts.Path, "Contents", "MacOS", requiredExecutable)
		if _, err := os.Stat(executable); err != nil {
			return report, fmt.Errorf("missing executable %s", executable)
		}
		report.Executable = true
		version, err := plistVersion(filepath.Join(opts.Path, "Contents", "Info.plist"))
		if err != nil {
			return report, err
		}
		report.Version = version
	} else {
		if _, err := os.Stat(filepath.Join(opts.Path, requiredExecutable+".exe")); err != nil {
			return report, fmt.Errorf("missing executable %s.exe", requiredExecutable)
		}
		report.Executable = true
	}
	for _, name := range requiredLicenses {
		if _, err := os.Stat(filepath.Join(contents, name)); err != nil {
			return report, fmt.Errorf("missing license file %s", name)
		}
		report.Licenses = append(report.Licenses, name)
	}
	if opts.Version != "" && report.Version != "" && report.Version != opts.Version {
		return report, fmt.Errorf("bundle version %s does not match %s", report.Version, opts.Version)
	}
	if opts.Zip != "" {
		if err := verifyZip(opts.Zip); err != nil {
			return report, err
		}
	}
	return report, nil
}

func verifyZip(file string) error {
	reader, err := zip.OpenReader(file)
	if err != nil {
		return err
	}
	defer reader.Close()
	found := map[string]bool{}
	for _, entry := range reader.File {
		for _, name := range requiredLicenses {
			if strings.HasSuffix(entry.Name, "/"+name) || entry.Name == name {
				found[name] = true
			}
		}
		if strings.HasSuffix(entry.Name, "/"+requiredExecutable) || strings.HasSuffix(entry.Name, "/"+requiredExecutable+".exe") {
			found["executable"] = true
		}
	}
	for _, name := range requiredLicenses {
		if !found[name] {
			return fmt.Errorf("zip %s is missing %s", file, name)
		}
	}
	if !found["executable"] {
		return fmt.Errorf("zip %s is missing %s", file, requiredExecutable)
	}
	return nil
}

var plistVersionPattern = regexp.MustCompile(`(?s)<key>CFBundleVersion</key>\s*<string>([^<]+)</string>`)

var plistValuePattern = regexp.MustCompile(`(?s)(<key>CFBundle(?:Version|ShortVersionString)</key>\s*<string>)[^<]*(</string>)`)

func plistVersion(file string) (string, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return "", err
	}
	match := plistVersionPattern.FindSubmatch(data)
	if len(match) != 2 {
		return "", fmt.Errorf("%s has no CFBundleVersion", file)
	}
	return strings.TrimSpace(string(match[1])), nil
}

type checksumOptions struct {
	Dir string
	Out string
}

func checksumCommand(args []string) error {
	flags := flag.NewFlagSet("checksums", flag.ContinueOnError)
	opts := checksumOptions{}
	flags.StringVar(&opts.Dir, "dir", "build/dist", "directory holding update artifacts")
	flags.StringVar(&opts.Out, "out", "", "output file (default <dir>/SHA256SUMS)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if opts.Out == "" {
		opts.Out = filepath.Join(opts.Dir, "SHA256SUMS")
	}
	count, err := writeChecksums(opts.Dir, opts.Out)
	if err != nil {
		return err
	}
	fmt.Printf("wrote %s (%d artifacts)\n", opts.Out, count)
	return nil
}

// writeChecksums lists the two in-app update artifacts (macOS app zip and the
// bare Windows exe) in sha256sum format. The Wails GitHub provider looks up
// the downloaded asset by base name in this file and skips verification when
// no line matches, so a missing entry must fail the release instead.
func writeChecksums(directory, target string) (int, error) {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return 0, err
	}
	names := []string{}
	for _, entry := range entries {
		if entry.IsDir() || !isUpdateArtifact(entry.Name()) {
			continue
		}
		names = append(names, entry.Name())
	}
	if len(names) == 0 {
		return 0, fmt.Errorf("%s holds no update artifacts", directory)
	}
	sort.Strings(names)
	var listing strings.Builder
	for _, name := range names {
		digest, err := fileSHA256(filepath.Join(directory, name))
		if err != nil {
			return 0, err
		}
		fmt.Fprintf(&listing, "%x  %s\n", digest, name)
	}
	if err := os.WriteFile(target, []byte(listing.String()), 0o644); err != nil {
		return 0, err
	}
	return len(names), nil
}

func isUpdateArtifact(name string) bool {
	lower := strings.ToLower(name)
	if !strings.HasPrefix(lower, strings.ToLower(productName)+"-") {
		return false
	}
	if strings.Contains(lower, "-setup") || strings.Contains(lower, "-installer") {
		return false
	}
	if strings.HasSuffix(lower, ".zip") && strings.Contains(lower, "-mac-") {
		return true
	}
	if strings.HasSuffix(lower, ".exe") && strings.Contains(lower, "-win-") {
		return true
	}
	return false
}

func fileSHA256(path string) ([sha256.Size]byte, error) {
	var digest [sha256.Size]byte
	file, err := os.Open(path)
	if err != nil {
		return digest, err
	}
	defer file.Close()
	hasher := sha256.New()
	if _, err := io.Copy(hasher, file); err != nil {
		return digest, err
	}
	copy(digest[:], hasher.Sum(nil))
	return digest, nil
}

type winInfoOptions struct {
	Template string
	Out      string
	Version  string
}

// winInfoCommand renders the Windows version resources from build/config.yml.
// build/windows/info.json is only a placeholder: the NSIS installer and the
// exe must carry the same version as the release tag.
func winInfoCommand(args []string) error {
	flags := flag.NewFlagSet("wininfo", flag.ContinueOnError)
	opts := winInfoOptions{}
	flags.StringVar(&opts.Template, "template", "build/windows/info.json", "Windows info.json template")
	flags.StringVar(&opts.Out, "out", "build/bin/windows-info.json", "rendered info.json")
	flags.StringVar(&opts.Version, "version", "", "product version (from build/config.yml)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if opts.Version == "" {
		return errors.New("-version is required")
	}
	rendered, err := renderWinInfo(opts.Template, opts.Version)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(opts.Out), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(opts.Out, rendered, 0o644); err != nil {
		return err
	}
	fmt.Println(opts.Out)
	return nil
}

func renderWinInfo(template, version string) ([]byte, error) {
	data, err := os.ReadFile(template)
	if err != nil {
		return nil, err
	}
	var document map[string]any
	if err := json.Unmarshal(data, &document); err != nil {
		return nil, fmt.Errorf("parse %s: %w", template, err)
	}
	if fixed, ok := document["fixed"].(map[string]any); ok {
		fixed["file_version"] = version
		fixed["product_version"] = version
	}
	if info, ok := document["info"].(map[string]any); ok {
		for _, value := range info {
			entry, ok := value.(map[string]any)
			if !ok {
				continue
			}
			entry["FileVersion"] = version
			entry["ProductVersion"] = version
		}
	}
	return json.MarshalIndent(document, "", "\t")
}
