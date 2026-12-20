import { Image, View } from "nsh";
import api from "../../assets/providers/api.svg";
import claude from "../../assets/providers/claude.svg";
import codex from "../../assets/providers/codex.svg";
import deepseek from "../../assets/providers/deepseek.svg";
import gemini from "../../assets/providers/gemini.svg";
import openai from "../../assets/providers/openai.svg";
import qwen from "../../assets/providers/qwen.svg";
import { providerLogoKey, type AiProviderKind } from "../core/ai-providers";

const LOGOS = {
  api: { src: api, label: "API" },
  claude: { src: claude, label: "Claude" },
  codex: { src: codex, label: "Codex" },
  deepseek: { src: deepseek, label: "DeepSeek" },
  gemini: { src: gemini, label: "Gemini" },
  openai: { src: openai, label: "OpenAI" },
  qwen: { src: qwen, label: "Qwen" },
};

export function ProviderLogo(props: {
  kind: AiProviderKind;
  model?: string;
  compact?: boolean;
  testID?: string;
}) {
  const logo = () => LOGOS[providerLogoKey(props.kind, props.model)];
  return (
    <View
      class="shrink-0 items-center justify-center bg-white"
      classList={{
        "h-5 w-5 rounded-md": !!props.compact,
        "h-7 w-7 rounded-(--radius) border border-border": !props.compact,
      }}
    >
      <Image
        testID={props.testID}
        src={logo().src}
        accessibilityLabel={logo().label}
        classList={{ "h-4 w-4": !!props.compact, "h-5 w-5": !props.compact }}
        style={{ objectFit: "contain" }}
      />
    </View>
  );
}
