# Boxhand build. Requires Go 1.26+ and Node 22.12+.
.PHONY: build web go dev clean release

build: web go

web:
	cd web && npm ci && npm run build

go:
	go build -trimpath -ldflags "-s -w" -o bin/boxhand$(if $(filter Windows_NT,$(OS)),.exe,) ./cmd/boxhand

# Dev: terminal 1 `go run ./cmd/boxhand --dev`, terminal 2 `cd web && npm run dev` (proxies /api to :7878)
dev:
	go run ./cmd/boxhand --dev

release: web
	GOOS=linux   GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o bin/boxhand-linux-amd64 ./cmd/boxhand
	GOOS=linux   GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o bin/boxhand-linux-arm64 ./cmd/boxhand
	GOOS=darwin  GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o bin/boxhand-darwin-arm64 ./cmd/boxhand
	GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o bin/boxhand-windows-amd64.exe ./cmd/boxhand

clean:
	rm -rf bin web/build/assets web/build/index.html web/build/favicon.svg
