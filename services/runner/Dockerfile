FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN CGO_ENABLED=0 go build -o /runner .

# The runner starts sandbox containers through the host's Docker socket.
FROM docker:27-cli
COPY --from=build /runner /usr/local/bin/runner
ENV RUNNER_MODE=docker WORKERS=4 WARM_POOL=2 METRICS_ADDR=:9100
EXPOSE 9100
CMD ["runner"]
