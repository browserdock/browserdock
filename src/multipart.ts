export type Part = { name: string; filename?: string; contentType?: string; data: Buffer };

export function parseMultipart(body: Buffer, contentType: string): Part[] {
  const boundary = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundary) throw new Error("multipart boundary missing");
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const parts: Part[] = [];
  let pos = body.indexOf(delimiter);
  while (pos >= 0) {
    let start = pos + delimiter.length;
    if (body.subarray(start, start + 2).toString() === "--") break;
    if (body.subarray(start, start + 2).toString() === "\r\n") start += 2;
    const next = body.indexOf(delimiter, start);
    if (next < 0) break;
    const chunk = body.subarray(start, next - 2);
    const headerEnd = chunk.indexOf("\r\n\r\n");
    if (headerEnd >= 0) {
      const headers = chunk.subarray(0, headerEnd).toString("utf8");
      const disposition = headers.match(/content-disposition:[^\r\n]*/i)?.[0] ?? "";
      const name = disposition.match(/\bname="([^"]*)"/i)?.[1] ?? "";
      const filename = disposition.match(/filename="([^"]*)"/i)?.[1];
      const type = headers.match(/content-type:\s*([^\r\n]+)/i)?.[1];
      parts.push({ name, filename, contentType: type, data: Buffer.from(chunk.subarray(headerEnd + 4)) });
    }
    pos = next;
  }
  return parts;
}
