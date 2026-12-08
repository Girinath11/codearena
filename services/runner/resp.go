package main

// A minimal Redis client written from scratch on top of the RESP protocol.
// The runner only needs PING, BRPOP and PUBLISH, so a tiny client keeps the
// service dependency-free and shows exactly what goes over the wire.

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"strconv"
	"time"
)

type RespClient struct {
	conn net.Conn
	r    *bufio.Reader
	w    *bufio.Writer
}

// ErrNil is returned for a RESP null reply (for example a BRPOP timeout).
var ErrNil = errors.New("redis: nil reply")

func DialRedis(addr string) (*RespClient, error) {
	conn, err := net.DialTimeout("tcp", addr, 5*time.Second)
	if err != nil {
		return nil, err
	}
	return &RespClient{conn: conn, r: bufio.NewReader(conn), w: bufio.NewWriter(conn)}, nil
}

func (c *RespClient) Close() error { return c.conn.Close() }

// Do sends one command and reads one reply.
// Replies come back as string, int64, []any, or nil.
func (c *RespClient) Do(args ...string) (any, error) {
	if err := writeCommand(c.w, args); err != nil {
		return nil, err
	}
	if err := c.w.Flush(); err != nil {
		return nil, err
	}
	return readReply(c.r)
}

// writeCommand encodes a command as a RESP array of bulk strings:
// *<count>\r\n then $<len>\r\n<bytes>\r\n for each argument.
func writeCommand(w *bufio.Writer, args []string) error {
	if _, err := fmt.Fprintf(w, "*%d\r\n", len(args)); err != nil {
		return err
	}
	for _, a := range args {
		if _, err := fmt.Fprintf(w, "$%d\r\n%s\r\n", len(a), a); err != nil {
			return err
		}
	}
	return nil
}

func readLine(r *bufio.Reader) (string, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return "", err
	}
	if len(line) < 2 || line[len(line)-2] != '\r' {
		return "", errors.New("redis: malformed line")
	}
	return line[:len(line)-2], nil
}

func readReply(r *bufio.Reader) (any, error) {
	line, err := readLine(r)
	if err != nil {
		return nil, err
	}
	if line == "" {
		return nil, errors.New("redis: empty reply")
	}
	body := line[1:]
	switch line[0] {
	case '+': // simple string
		return body, nil
	case '-': // error
		return nil, errors.New("redis: " + body)
	case ':': // integer
		return strconv.ParseInt(body, 10, 64)
	case '$': // bulk string
		n, err := strconv.Atoi(body)
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, ErrNil
		}
		buf := make([]byte, n+2)
		if _, err := ioReadFull(r, buf); err != nil {
			return nil, err
		}
		return string(buf[:n]), nil
	case '*': // array
		n, err := strconv.Atoi(body)
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, ErrNil
		}
		out := make([]any, n)
		for i := 0; i < n; i++ {
			v, err := readReply(r)
			if err != nil && err != ErrNil {
				return nil, err
			}
			out[i] = v
		}
		return out, nil
	}
	return nil, fmt.Errorf("redis: unknown reply type %q", line[0])
}

func ioReadFull(r *bufio.Reader, buf []byte) (int, error) {
	read := 0
	for read < len(buf) {
		n, err := r.Read(buf[read:])
		read += n
		if err != nil {
			return read, err
		}
	}
	return read, nil
}

// BRPop blocks until a job arrives or the timeout passes (then returns ErrNil).
func (c *RespClient) BRPop(key string, timeout time.Duration) (string, error) {
	c.conn.SetReadDeadline(time.Now().Add(timeout + 5*time.Second))
	defer c.conn.SetReadDeadline(time.Time{})
	v, err := c.Do("BRPOP", key, strconv.Itoa(int(timeout.Seconds())))
	if err != nil {
		return "", err
	}
	arr, ok := v.([]any)
	if !ok || len(arr) != 2 {
		return "", errors.New("redis: unexpected BRPOP reply")
	}
	s, _ := arr[1].(string)
	return s, nil
}

func (c *RespClient) Publish(channel, msg string) error {
	_, err := c.Do("PUBLISH", channel, msg)
	return err
}
