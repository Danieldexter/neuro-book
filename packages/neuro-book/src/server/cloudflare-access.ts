/** 个人远程入口的身份验证。JWKS 地址只从本机配置生成，令牌的头和 payload 都不能选择密钥来源。 */
import {createRemoteJWKSet, jwtVerify} from "jose";
import type {JWTVerifyGetKey} from "jose";
import type {RemoteAccess} from "@notnotype/nb-host/server";

export interface CloudflareConfig {
    readonly origin: string;
    readonly team: string;
    readonly audience: string;
    readonly email: string;
    readonly port: number;
}

export function createCloudflareAccess(config: CloudflareConfig, keys?: JWTVerifyGetKey): RemoteAccess {
    const issuer = `https://${config.team}.cloudflareaccess.com`;
    const jwks = keys ?? createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    return {
        origin: config.origin,
        port: config.port,
        async authenticate(request) {
            const assertion = request.headers.get("cf-access-jwt-assertion");
            if (!assertion) return null;
            try {
                const {payload} = await jwtVerify(assertion, jwks, {
                    issuer, audience: config.audience, algorithms: ["RS256"], requiredClaims: ["exp", "email", "type"],
                });
                if (payload.type !== "app" || typeof payload.email !== "string" || payload.email.toLowerCase() !== config.email) return null;
                return typeof payload.exp === "number" ? payload.exp * 1000 : null;
            } catch {
                // 签名、声明或取公钥失败都不能进入工作台。原始断言不得进入诊断。
                return null;
            }
        },
    };
}
