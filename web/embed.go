// Package web embeds the built web app (React + Mantine, built into web/build by Vite).
package web

import (
	"embed"
	"io/fs"
)

//go:embed all:build
var build embed.FS

// FS returns the built UI.
func FS() (fs.FS, error) {
	sub, err := fs.Sub(build, "build")
	if err != nil {
		return nil, err
	}
	if _, err := fs.Stat(sub, "index.html"); err != nil {
		return nil, err
	}
	return sub, nil
}
