// Each peer picks a fresh challenge. Bind every encrypted frame to its
// recipient and sequence number so reconnecting can't replay a write.
export const port = 37651;
export const validKey = key => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);

export function channel(socket, secret, role, onReady, onRequest) {
  const encoder = new TextEncoder();
  const key = crypto.subtle.importKey("raw", Uint8Array.from(secret.match(/../g), x => parseInt(x, 16)),
    "AES-GCM", false, ["encrypt", "decrypt"]);
  const local = crypto.randomUUID();
  const remoteRole = role === "app" ? "server" : "app";
  let remote, sent = 0, received = 0;
  let incoming = Promise.resolve(), outgoing = Promise.resolve();
  const timer = setTimeout(() => socket.close(), 5000);
  socket.addEventListener("close", () => clearTimeout(timer));
  socket.binaryType = "arraybuffer";
  socket.send(local);

  function send(data) {
    outgoing = outgoing.then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const additionalData = encoder.encode(remoteRole + remote + sent++);
      const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData },
        await key, encoder.encode(JSON.stringify(data)));
      const frame = new Uint8Array(12 + bytes.byteLength);
      frame.set(iv);
      frame.set(new Uint8Array(bytes), 12);
      socket.send(frame);
    }).catch(() => socket.close());
  }

  socket.addEventListener("message", ({ data }) => {
    incoming = incoming.then(async () => {
      if (!remote) {
        if (typeof data !== "string" || !/^[a-f0-9-]{36}$/.test(data)) return socket.close();
        remote = data;
        return send({ hello: role });
      }
      const additionalData = encoder.encode(role + local + received++);
      const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.slice(0, 12), additionalData },
        await key, data.slice(12));
      const message = JSON.parse(new TextDecoder().decode(bytes));
      if (socket.readyState !== 1) return;
      if (received === 1) {
        if (message.hello !== remoteRole) return socket.close();
        clearTimeout(timer);
        return onReady(send);
      }
      await onRequest(message, send);
    }).catch(() => socket.close());
  });
}
