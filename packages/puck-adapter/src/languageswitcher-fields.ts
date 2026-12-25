import type { Fields } from "@puckeditor/core";
import type { LanguageSwitcherProps } from "@prefab/blocks";

export const languageSwitcherFields: Fields<LanguageSwitcherProps> = {
  align: {
    type: "select",
    label: "Alignment",
    options: [
      { label: "Left", value: "start" },
      { label: "Center", value: "center" },
      { label: "Right", value: "end" },
    ],
  },
};
