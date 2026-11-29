// Command boxhand is a web UI for tsbox.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/boxhand/boxhand/internal/activity"
	"github.com/boxhand/boxhand/internal/api"
	"github.com/boxhand/boxhand/internal/auth"
	"github.com/boxhand/boxhand/internal/envs"
	"github.com/boxhand/boxhand/internal/notify"
	"github.com/boxhand/boxhand/internal/projects"
	"github.com/boxhand/boxhand/internal/schedule"
	"github.com/boxhand/boxhand/internal/settings"
	"github.com/boxhand/boxhand/web"
)

var version = "0.2.0-dev"

func main() {
	if len(os.Args) > 1 && os.Args[1] == "user" {
		userCommand(os.Args[2:])
		return
	}
	listen := flag.String("listen", envOr("BOXHAND_LISTEN", "127.0.0.1:7878"), "address of the web server")
	host := flag.String("host", os.Getenv("TSBOX_HOST"), "tsboxd address of the default environment (unix://… or npipe://…); empty = auto (first start only)")
	bin := flag.String("tsbox", envOr("BOXHAND_TSBOX", "tsbox"), "path to the tsbox CLI (up/down, doctor, daemon autostart)")
	data := flag.String("data", envOr("BOXHAND_DATA", defaultDataDir()), "data directory of Boxhand")
	dev := flag.Bool("dev", false, "do not serve the UI (use the Vite dev server)")
	tlsCert := flag.String("tls-cert", os.Getenv("BOXHAND_TLS_CERT"), "TLS certificate file (PEM)")
	tlsKey := flag.String("tls-key", os.Getenv("BOXHAND_TLS_KEY"), "TLS private key file (PEM)")
	insecureHTTP := flag.Bool("insecure-http", false, "allow plain HTTP on a network address (only behind a TLS reverse proxy)")
	showVersion := flag.Bool("version", false, "print the version")
	flag.Parse()

	if *showVersion {
		fmt.Println("boxhand", version)
		return
	}
	log.SetPrefix("boxhand: ")

	loopback := api.IsLoopbackListen(*listen)
	if (*tlsCert == "") != (*tlsKey == "") {
		log.Fatal("--tls-cert and --tls-key must be set together")
	}
	useTLS := *tlsCert != ""
	if !loopback && !useTLS && !*insecureHTTP {
		log.Fatalf("%s is reachable from other hosts, and passwords would travel unencrypted. Access to tsbox equals "+
			"root rights: set --tls-cert and --tls-key, listen on 127.0.0.1, or use --insecure-http behind a TLS reverse proxy", *listen)
	}

	accounts, err := auth.Open(*data)
	if err != nil {
		log.Fatal(err)
	}
	if password := os.Getenv("BOXHAND_PASSWORD"); password != "" {
		if accounts.HasUsers() {
			log.Print("BOXHAND_PASSWORD is ignored because accounts exist; it can be removed")
		} else if _, err := accounts.Migrate(password); err != nil {
			log.Fatal(err)
		} else {
			log.Print(`BOXHAND_PASSWORD was turned into the account "admin"; it can be removed now`)
		}
	}
	setupCode := ""
	if !loopback && !accounts.HasUsers() {
		setupCode = auth.RandomCode()
		log.Printf("no accounts yet: open Boxhand and create the first one with the setup code %s", setupCode)
	}

	store, err := projects.Open(filepath.Join(*data, "projects.json"))
	if err != nil {
		log.Fatal(err)
	}
	environments, err := envs.Open(*data, *bin, *host)
	if err != nil {
		log.Fatal(err)
	}

	var ui fs.FS
	if !*dev {
		ui, err = web.FS()
		if err != nil {
			log.Fatalf("UI missing from the build (run `npm run build` in web/ first, or use --dev): %v", err)
		}
	}

	actLog, err := activity.Open(*data)
	if err != nil {
		log.Fatal(err)
	}
	settingsStore, err := settings.Open(*data)
	if err != nil {
		log.Fatal(err)
	}
	srv := &api.Server{
		Envs:         environments,
		Projects:     store,
		Activity:     actLog,
		Settings:     settingsStore,
		Version:      version,
		UI:           ui,
		Listen:       *listen,
		LoopbackOnly: loopback,
		TLS:          useTLS,
		SetupCode:    setupCode,
		Auth:         accounts,
		History:      projects.OpenHistory(*data),
		DataDir:      *data,
	}
	if srv.Notify, err = notify.Open(*data); err != nil {
		log.Fatal(err)
	}
	srv.Schedules, err = schedule.Open(*data, srv.RunSchedule)
	if err != nil {
		log.Fatal(err)
	}
	guard := api.Guard{LoopbackOnly: loopback}

	hs := &http.Server{
		Addr:              *listen,
		Handler:           guard.Wrap(srv.Handler()),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go srv.Schedules.Loop(ctx)
	go srv.WatchEvents(ctx)
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = hs.Shutdown(sctx)
	}()

	scheme := "http"
	if useTLS {
		scheme = "https"
	}
	log.Printf("Boxhand %s listening on %s://%s", version, scheme, *listen)
	if useTLS {
		err = hs.ListenAndServeTLS(*tlsCert, *tlsKey)
	} else {
		err = hs.ListenAndServe()
	}
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

// userCommand handles `boxhand user reset-password <name>`, the way back in after losing a password.
func userCommand(args []string) {
	fset := flag.NewFlagSet("user", flag.ExitOnError)
	data := fset.String("data", envOr("BOXHAND_DATA", defaultDataDir()), "data directory of Boxhand")
	usage := "usage: boxhand user reset-password [--data DIR] <name>"
	if len(args) == 0 || args[0] != "reset-password" {
		log.Fatal(usage)
	}
	_ = fset.Parse(args[1:])
	if fset.NArg() != 1 {
		log.Fatal(usage)
	}
	accounts, err := auth.Open(*data)
	if err != nil {
		log.Fatal(err)
	}
	password, err := accounts.ResetPassword(fset.Arg(0))
	if err != nil {
		log.Fatalf("%s: %v", fset.Arg(0), err)
	}
	fmt.Printf("New password for %s: %s\nAll sessions of this user were ended. Change it after logging in.\n", fset.Arg(0), password)
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func defaultDataDir() string {
	if d, err := os.UserConfigDir(); err == nil {
		return filepath.Join(d, "boxhand")
	}
	return ".boxhand"
}
