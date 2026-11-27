// 屏幕源与显示器的对应关系。display_id 在部分 Windows 会话（远程桌面、
// 旧显卡驱动）里为空，此时按「Screen 2」里的序号回退，再退到 getSources
// 的返回顺序。
export interface ScreenSourceLike {
  id: string;
  name: string;
  display_id: string;
  thumbnail: { isEmpty(): boolean };
}

export function pickSource<T extends ScreenSourceLike>(
  sources: T[],
  displayId: string,
  index: number,
): T | undefined {
  const byDisplay = sources.find(
    (item) => item.display_id && item.display_id === displayId,
  );
  if (byDisplay) return byDisplay;
  const byName = sources.find((item) => {
    const matched = /^Screen (\d+)$/i.exec(item.name.trim());
    return matched ? Number(matched[1]) - 1 === index : false;
  });
  return byName ?? sources[index] ?? sources[0];
}
