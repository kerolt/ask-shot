import { RefreshCw, Wifi } from "lucide-react";
import { Button } from "../../../ui/components/button.tsx";
import { Card } from "../../../ui/components/card.tsx";

interface QrSectionProps {
  qr: string;
  online: boolean;
  coverText: string;
  expiresAt: number;
  onRefresh: () => void;
}

export function QrSection({
  qr,
  online,
  coverText,
  expiresAt,
  onRefresh,
}: QrSectionProps) {
  const minutes = Math.max(1, Math.ceil((expiresAt - Date.now()) / 60000));
  return (
    <Card className="flex flex-col items-center gap-4 p-6">
      <div className="relative size-56">
        <img
          id="qr"
          src={qr}
          alt="用手机相机扫描连接"
          width={224}
          height={224}
          className="size-56 rounded-md"
        />
        {!online && (
          <div
            id="qr-cover"
            className="absolute inset-0 flex items-center justify-center rounded-md bg-card/92 p-4 text-center text-sm text-muted-foreground"
          >
            {coverText}
          </div>
        )}
      </div>
      <div className="space-y-1.5 text-center">
        <h2 className="text-base font-semibold">用手机相机扫码</h2>
        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Wifi className="size-3.5" aria-hidden="true" />
          手机与电脑连接同一 Wi-Fi
        </p>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span id="expiry">{minutes} 分钟内有效</span>
        <span aria-hidden="true">·</span>
        <Button
          id="refresh-code"
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={onRefresh}
        >
          <RefreshCw aria-hidden="true" />
          换一个码
        </Button>
      </div>
    </Card>
  );
}
