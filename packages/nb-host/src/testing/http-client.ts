/** 真实 HTTP 请求允许指定 Host，给回环监听上的公开域名入口做合同测试。浏览器与 fetch 不能替测试设置这个头。 */
import {request} from "node:http";
import type {IncomingHttpHeaders} from "node:http";

export function requestHttp(url: string, options: {readonly method?: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string} = {}): Promise<{readonly status: number; readonly headers: IncomingHttpHeaders; readonly text: string}> {
    return new Promise((resolve, reject) => {
        const outgoing = request(url, {method: options.method ?? "GET", headers: options.headers}, (response) => {
            const chunks: Buffer[] = [];
            response.on("data", (chunk: Buffer) => chunks.push(chunk));
            response.on("error", reject);
            response.on("end", () => resolve({status: response.statusCode ?? 0, headers: response.headers, text: Buffer.concat(chunks).toString("utf8")}));
        });
        outgoing.on("error", reject);
        outgoing.end(options.body);
    });
}
