import type { ConnectionState } from "../../../shared/contracts.ts";
import { Button } from "../../../ui/components/button.tsx";

interface ManualSectionProps {
  state: ConnectionState | null;
  onCopy: () => void;
  onSelectNetwork: (address: string) => void;
}

export function ManualSection({
  state,
  onCopy,
  onSelectNetwork,
}: ManualSectionProps) {
  const networks = state?.networks ?? [];
  const selected = state?.selectedAddress ?? "";
  const code = state?.code ?? "";
  return (
    <details className="group rounded-lg border border-border bg-card">
      <summary className="cursor-pointer select-none list-none px-5 py-3.5 text-sm font-medium marker:hidden after:float-right after:text-muted-foreground after:content-['▸'] group-open:after:content-['▾']">
        手动连接与网络设置
      </summary>
      <div className="grid gap-4 border-t border-border px-5 py-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="text-xs text-muted-foreground">
            在手机浏览器打开
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <code
              id="address"
              className="min-w-0 flex-1 truncate rounded-md border border-border bg-muted/50 px-3 py-1.5 text-sm"
            >
              {state?.baseUrl ?? ""}
            </code>
            <Button id="copy" variant="outline" size="sm" onClick={onCopy}>
              复制
            </Button>
          </div>
        </div>
        <div>
          <label className="text-xs text-muted-foreground">连接码</label>
          <strong
            id="code"
            className="mt-1.5 block text-lg font-semibold tracking-widest"
          >
            {code ? code.slice(0, 3) + " " + code.slice(3) : "··· ···"}
          </strong>
        </div>
        <div>
          <label htmlFor="networks" className="text-xs text-muted-foreground">
            局域网地址
          </label>
          <select
            id="networks"
            value={selected}
            onChange={(event) => onSelectNetwork(event.target.value)}
            className="mt-1.5 h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {networks.map((item) => (
              <option key={item.address} value={item.address}>
                {item.name + " · " + item.address}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
          手机连不上时，可换用个人热点。Windows 防火墙请选择允许专用网络。
        </p>
      </div>
    </details>
  );
}
