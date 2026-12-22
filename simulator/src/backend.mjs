// 访问后端 REST 接口（HTTP Basic）。错误统一抛 BackendError，带 HTTP 状态与后端的 error 字段。
export class BackendError extends Error {
  constructor(status, message, path) {
    super(message);
    this.status = status;
    this.path = path;
  }
}

export function createClient(baseUrl, username, password, loginPath = null) {
  const authHeader = "Basic " + Buffer.from(`${username}:${password}`, "utf8").toString("base64");

  let session = "";
  let login;
  async function call(method, path, body, retry = true) {
    if (!session && loginPath && path !== loginPath) {
      login ??= call("POST", loginPath, {}).finally(() => { login = undefined; });
      await login;
    }
    const cookie = session;
    let res;
    try {
      res = await fetch(baseUrl + "/api" + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : { Authorization: authHeader }),
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      throw new BackendError(0, `无法连接后端 ${baseUrl}（${e.cause?.code ?? e.name}）`, path);
    }
    const text = await res.text();
    if (path === loginPath && res.ok)
      session = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    if (res.status === 401 && retry && cookie) {
      if (session === cookie) session = "";
      return call(method,path,body,false);
    }
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const msg = data && typeof data === "object" && data.error ? data.error : `HTTP ${res.status}`;
      throw new BackendError(res.status, msg, path);
    }
    return data;
  }

  return {
    username,
    get: (p) => call("GET", p),
    post: (p, b) => call("POST", p, b ?? {}),
    put: (p, b) => call("PUT", p, b),
    del: (p) => call("DELETE", p),
  };
}
