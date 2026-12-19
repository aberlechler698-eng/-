import { Request } from 'express';

/**
 * 读取当前请求声明的操作人 ID。
 * 注意：当前为内部单机试点模式，依赖请求头切换演示角色；正式上线多用户前必须替换为登录态 JWT/SSO 中间件。
 */
export function getActorId(req: Request): string {
  const hdr = req.header('x-user-id');
  return hdr && hdr.trim() ? hdr.trim() : 'admin';
}
