import { Smartphone } from "lucide-react";
import { Button } from "../../../ui/components/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "../../../ui/components/card.tsx";

export interface DeviceRow {
  id: string;
  name: string;
  activity: string;
}

interface DevicesSectionProps {
  devices: DeviceRow[];
  paused: boolean;
  onRevoke: (id: string) => void;
}

export function DevicesSection({
  devices,
  paused,
  onRevoke,
}: DevicesSectionProps) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>已配对设备</CardTitle>
        <span id="device-count" className="text-xs text-muted-foreground">
          {devices.length} 台
        </span>
      </CardHeader>
      <CardContent>
        <div id="devices" className="flex flex-col gap-1">
          {devices.length === 0 && (
            <p className="py-3 text-center text-sm text-muted-foreground">
              等待手机连接
            </p>
          )}
          {devices.map((device) => (
            <div
              key={device.id}
              className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/60"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <Smartphone className="size-4.5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{device.name}</p>
                <p className="text-xs text-muted-foreground">
                  {paused ? "访问已暂停" : device.activity}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => onRevoke(device.id)}
              >
                取消配对
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
