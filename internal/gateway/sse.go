package gateway

import (
	"encoding/json"
	"errors"
	"net/http"
	"sync"

	"github.com/kerolt/ask-shot/internal/contracts"
)

var errSSEClosed = errors.New("sse response is closed")

// SSEWriter owns one text/event-stream response and serializes frames and
// heartbeats so a slow chat stream cannot interleave writes.
type SSEWriter struct {
	mu     sync.Mutex
	writer http.ResponseWriter
	flush  http.Flusher
	closed bool
	failed bool
	frames int
	bytes  int
}

// NewSSEWriter writes the headers and returns a writer for phone-compatible
// data frames. The caller must call Close when the stream ends.
func NewSSEWriter(writer http.ResponseWriter) (*SSEWriter, error) {
	flush, ok := writer.(http.Flusher)
	if !ok {
		return nil, errors.New("sse requires http.Flusher")
	}
	writer.Header().Set("Content-Type", "text/event-stream")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("Connection", "keep-alive")
	writer.WriteHeader(http.StatusOK)
	flush.Flush()
	return &SSEWriter{writer: writer, flush: flush}, nil
}

// Send writes one JSON data frame and flushes it immediately.
func (w *SSEWriter) Send(event contracts.ChatStreamEvent) error {
	payload, err := json.Marshal(event)
	if err != nil {
		return err
	}
	return w.write(append(append([]byte("data: "), payload...), []byte("\n\n")...))
}

// Heartbeat writes an SSE comment frame to keep idle connections alive.
func (w *SSEWriter) Heartbeat() error {
	return w.write([]byte(": keep-alive\n\n"))
}

func (w *SSEWriter) write(frame []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		return errSSEClosed
	}
	if _, err := w.writer.Write(frame); err != nil {
		w.failed = true
		return err
	}
	w.flush.Flush()
	w.frames++
	w.bytes += len(frame)
	return nil
}

// Failed reports whether the response writer rejected a frame.
func (w *SSEWriter) Failed() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.failed
}

// Close marks the response as complete. It intentionally does not write a
// terminal frame because the chat contract supplies done or error events.
func (w *SSEWriter) Close() {
	w.mu.Lock()
	w.closed = true
	w.mu.Unlock()
}

// Stats returns the number of frames and bytes written to this stream.
func (w *SSEWriter) Stats() (frames, bytes int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.frames, w.bytes
}
