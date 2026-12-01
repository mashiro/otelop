import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { useServices } from "@/hooks/use-services";

export function ServiceSelect({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (service: string) => void;
}) {
  const { services } = useServices();
  return (
    <Combobox
      items={services.map((service) => service.name)}
      value={value ?? null}
      onValueChange={(service) => {
        if (service) onChange(service);
      }}
    >
      <ComboboxTrigger aria-label="Service" render={<Button variant="outline" />}>
        <span className="max-w-80 truncate font-mono font-semibold">
          {value ?? "Select a service"}
        </span>
      </ComboboxTrigger>
      <ComboboxContent className="w-72">
        <ComboboxInput showTrigger={false} placeholder="Search services…" />
        <ComboboxEmpty>No matching services.</ComboboxEmpty>
        <ComboboxList>
          {(service: string) => (
            <ComboboxItem key={service} value={service}>
              <span className="truncate font-mono text-xs">{service}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
