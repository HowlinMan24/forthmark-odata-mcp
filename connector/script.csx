// Unpacks gzip replies from SAP so Copilot Studio gets plain JSON.
// SAP's sandbox gateway sends gzip even when asked not to.
using System.IO.Compression;
using System.Net.Http.Headers;

public class Script : ScriptBase
{
    public override async Task<HttpResponseMessage> ExecuteAsync()
    {
        this.Context.Request.Headers.Remove("Accept-Encoding");
        this.Context.Request.Headers.TryAddWithoutValidation("Accept-Encoding", "identity");

        var response = await this.Context.SendAsync(this.Context.Request, this.CancellationToken).ConfigureAwait(false);
        var bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);

        // gzip data always starts with the bytes 1F 8B
        if (bytes.Length > 2 && bytes[0] == 0x1f && bytes[1] == 0x8b)
        {
            using (var input = new MemoryStream(bytes))
            using (var gzip = new GZipStream(input, CompressionMode.Decompress))
            using (var output = new MemoryStream())
            {
                gzip.CopyTo(output);
                bytes = output.ToArray();
            }
        }

        var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = response.Content.Headers.ContentType ?? new MediaTypeHeaderValue("application/json");
        response.Content = content;
        return response;
    }
}
