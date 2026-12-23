package config

import (
	"errors"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

const (
	RoleLogger  = "logger"
	RoleBuilder = "builder"
	RoleBuild   = "build"
	RoleServer  = "server"
	RoleLegacy  = "legacy"
	RoleSync    = "sync"
	RoleDHCP    = "dhcp"

	DeviceCatalogFile = "logcollector.devices"
	maxBackups        = 10
)

var configPrefixPattern = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,79}$`)

// ComposeConfigName appends the fixed role suffix. Callers only supply the prefix.
func ComposeConfigName(prefix, role string) (string, error) {
	prefix = strings.TrimSpace(prefix)
	role = strings.TrimSpace(role)
	if !configPrefixPattern.MatchString(prefix) || strings.Contains(prefix, "..") || strings.HasSuffix(prefix, ".") {
		return "", errors.New("配置名称支持中英文字母、数字、点号、下划线和中划线；须以字母或数字开头，不能包含连续点号或以点号结尾")
	}
	if lower := strings.ToLower(prefix); strings.HasSuffix(lower, ".yaml") || strings.HasSuffix(lower, ".yml") {
		return "", errors.New("配置名称无需填写 YAML 扩展名")
	}
	switch role {
	case RoleLogger, RoleBuilder, RoleServer, RoleBuild, RoleSync, RoleDHCP:
	default:
		return "", errors.New("配置类型无效")
	}
	suffix := role
	if role == RoleLogger {
		suffix = "log"
	}
	return prefix + "." + suffix + ".yaml", nil
}

// ConfigRole reports the fixed suffix role. Older logger files without a suffix stay legacy.
func ConfigRole(name string) string {
	base := strings.TrimSuffix(name, filepath.Ext(name))
	switch {
	case strings.HasSuffix(base, ".log"), strings.HasSuffix(base, "."+RoleLogger):
		return RoleLogger
	case strings.HasSuffix(base, ".build"):
		return RoleBuild
	case strings.HasSuffix(base, "."+RoleBuilder):
		return RoleBuilder
	case strings.HasSuffix(base, ".sync"):
		return RoleSync
	case strings.HasSuffix(base, ".dhcp"):
		return RoleDHCP
	case strings.HasSuffix(base, "."+RoleServer):
		return RoleServer
	default:
		return RoleLegacy
	}
}

func ConfigPrefix(name string) string {
	base := strings.TrimSuffix(name, filepath.Ext(name))
	role := ConfigRole(name)
	if role == RoleLegacy {
		return base
	}
	return base[:strings.LastIndex(base, ".")]
}

func IsLoggerName(name string) bool {
	if err := ValidateConfigName(name); err != nil {
		return false
	}
	switch ConfigRole(name) {
	case RoleLogger, RoleLegacy:
		return true
	default:
		return false
	}
}

func roleSuffix(name, role string) bool {
	if err := ValidateConfigName(name); err != nil {
		return false
	}
	return ConfigRole(name) == role
}

func IsBuildName(name string) bool { return roleSuffix(name, RoleBuild) }

func IsBuilderName(name string) bool { return IsBuildName(name) || roleSuffix(name, RoleBuilder) }

func IsServerName(name string) bool { return IsBuildName(name) || roleSuffix(name, RoleServer) }

func LoggerNames(names []string) []string {
	kept := make([]string, 0, len(names))
	for _, name := range names {
		if IsLoggerName(name) {
			kept = append(kept, name)
		}
	}
	return kept
}

// BackupsToDrop chooses the oldest names to remove so one new backup still fits in maxBackups.
// names must already belong to a single file. Lexical order matches the timestamp format.
func BackupsToDrop(names []string, keep int) []string {
	if keep < 1 {
		keep = maxBackups
	}
	ordered := append([]string(nil), names...)
	sort.Strings(ordered)
	if len(ordered) < keep {
		return nil
	}
	drop := len(ordered) - (keep - 1)
	return ordered[:drop]
}
