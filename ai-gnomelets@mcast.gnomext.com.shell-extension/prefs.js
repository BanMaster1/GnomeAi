import Adw from "gi://Adw";
import Gio from "gi://Gio";
import GdkPixbuf from "gi://GdkPixbuf";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import { PetConfigManager } from "./pet-config.js";
import {
  ExpressionManager,
  getExpressionStorageDirectory,
} from "./expression-manager.js";
import {
  ANIMATION_STATES,
  DEFAULT_ROW_MAP,
  getSpriteAnimationConfig,
  setSpriteAnimationConfig,
} from "./sprite-animation.js";

import {
  ExtensionPreferences,
  gettext as _,
} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

export default class DesktopGnomeletsPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    const settings = this.getSettings();

    const page = new Adw.PreferencesPage();
    const group = new Adw.PreferencesGroup();
    page.add(group);

    // Gnomelet Character Group
    const charExpander = new Adw.ExpanderRow({
      title: "Gnomelet Characters",
      subtitle: "Select installed or imported characters to display",
    });
    group.add(charExpander);

    const importCharacterRow = new Adw.ActionRow({
      title: "Import a character",
      subtitle: "Choose up to eight PNG, WebP, or GIF frames",
    });
    const importCharacterButton = new Gtk.Button({
      label: "Import…",
      valign: Gtk.Align.CENTER,
    });
    const importSpriteSheetButton = new Gtk.Button({
      label: "Import sprite sheet…",
      valign: Gtk.Align.CENTER,
    });
    importCharacterRow.add_suffix(importCharacterButton);
    importCharacterRow.add_suffix(importSpriteSheetButton);
    charExpander.add_row(importCharacterRow);

    const renderedTypes = new Set();
    const addCharacterTypeRow = (type, selected) => {
      if (renderedTypes.has(type)) return;
      renderedTypes.add(type);
      const row = new Adw.ActionRow({ title: type });
      const check = new Gtk.CheckButton({
        active: selected,
        valign: Gtk.Align.CENTER,
      });
      check.connect("toggled", () => {
        const current = new Set(settings.get_strv("gnomelet-type"));
        if (check.active) current.add(type);
        else current.delete(type);
        settings.set_strv("gnomelet-type", [...current]);
      });
      row.add_suffix(check);
      charExpander.add_row(row);
    };

    importCharacterButton.connect("clicked", () => {
      const chooser = new Gtk.FileChooserNative({
        title: "Import character frames",
        transient_for: window,
        action: Gtk.FileChooserAction.OPEN,
        accept_label: "Continue",
        cancel_label: "Cancel",
      });
      chooser.set_select_multiple(true);
      const filter = new Gtk.FileFilter({ name: "PNG, WebP, and GIF images" });
      filter.add_mime_type("image/png");
      filter.add_mime_type("image/webp");
      filter.add_mime_type("image/gif");
      chooser.add_filter(filter);
      chooser.connect("response", (dialog, response) => {
        if (response !== Gtk.ResponseType.ACCEPT) {
          dialog.destroy();
          return;
        }

        const selectedFiles = dialog.get_files();
        const sources = [];
        for (let i = 0; i < selectedFiles.get_n_items(); i++) {
          sources.push(selectedFiles.get_item(i));
        }
        if (sources.length === 0 || sources.length > 8) {
          importCharacterRow.subtitle = "Choose between one and eight image files";
          dialog.destroy();
          return;
        }
        sources.sort((a, b) => a.get_basename().localeCompare(b.get_basename(), undefined, { numeric: true }));
        const firstName = sources[0].get_basename().replace(/\.[^.]+$/, "");

        const nameDialog = new Gtk.Dialog({
          title: "Name your character",
          transient_for: window,
          modal: true,
        });
        nameDialog.add_button("Cancel", Gtk.ResponseType.CANCEL);
        nameDialog.add_button("Import character", Gtk.ResponseType.ACCEPT);
        const nameEntry = new Gtk.Entry({
          text: firstName,
          placeholder_text: "Character name",
          margin_top: 12,
          margin_bottom: 12,
          margin_start: 12,
          margin_end: 12,
        });
        nameDialog.get_content_area().append(nameEntry);
        nameDialog.connect("response", (nameWindow, nameResponse) => {
          if (nameResponse === Gtk.ResponseType.ACCEPT) {
            const typeName = nameEntry.get_text().trim()
              .replace(/[\\/<>:"|?*]+/g, "-")
              .replace(/^\.+|\.+$/g, "");
            if (!typeName) {
              importCharacterRow.subtitle = "Enter a valid character name";
            } else {
              const customRoot = Gio.File.new_for_path(
                GLib.build_filenamev([GLib.get_user_data_dir(), "ai-gnomepets", "characters"]),
              );
              const destinationDir = customRoot.get_child(typeName);
              const bundledCharacterDir = Gio.File.new_for_uri(import.meta.url)
                .get_parent()
                .get_child("images")
                .get_child(typeName);
              if (destinationDir.query_exists(null) || bundledCharacterDir.query_exists(null)) {
                importCharacterRow.subtitle = "That character name already exists";
              } else {
                try {
                  if (!customRoot.query_exists(null)) {
                    customRoot.make_directory_with_parents(null);
                  }
                  destinationDir.make_directory(null);
                  for (let frame = 0; frame < 8; frame++) {
                    const source = sources[frame % sources.length];
                    const extension = source.get_basename().match(/\.[^.]+$/)?.[0]?.toLowerCase() || ".png";
                    source.copy(
                      destinationDir.get_child(`${frame}${extension}`),
                      Gio.FileCopyFlags.NONE,
                      null,
                      null,
                    );
                  }
                  addCharacterTypeRow(typeName, true);
                  const chosen = new Set(settings.get_strv("gnomelet-type"));
                  chosen.add(typeName);
                  settings.set_strv("gnomelet-type", [...chosen]);
                  importCharacterRow.subtitle = `${typeName} imported`;
                } catch (e) {
                  console.error("Could not import character:", e);
                  importCharacterRow.subtitle = e.message;
                }
              }
            }
          }
          nameWindow.destroy();
        });
        nameDialog.present();
        dialog.destroy();
      });
      chooser.show();
    });

    importSpriteSheetButton.connect("clicked", () => {
      this._chooseSpriteSheet(window, settings, importCharacterRow, addCharacterTypeRow);
    });

    // Dynamic listing of gnomelet types
    const file = Gio.File.new_for_uri(import.meta.url);
    const imagesDir = file.get_parent().get_child("images");

    imagesDir.enumerate_children_async(
      "standard::name,standard::type",
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_DEFAULT,
      null,
      (obj, res) => {
        let types = [];
        try {
          let enumerator = obj.enumerate_children_finish(res);
          let info;
          while ((info = enumerator.next_file(null))) {
            if (info.get_file_type() === Gio.FileType.DIRECTORY) {
              types.push(info.get_name());
            }
          }
        } catch (e) {
          console.error("Failed to list gnomelet types:", e);
        }

        const customRoot = Gio.File.new_for_path(
          GLib.build_filenamev([GLib.get_user_data_dir(), "ai-gnomepets", "characters"]),
        );
        if (customRoot.query_exists(null)) {
          try {
            const customEnumerator = customRoot.enumerate_children(
              "standard::name,standard::type",
              Gio.FileQueryInfoFlags.NONE,
              null,
            );
            let customInfo;
            while ((customInfo = customEnumerator.next_file(null))) {
              if (customInfo.get_file_type() === Gio.FileType.DIRECTORY) {
                types.push(customInfo.get_name());
              }
            }
            customEnumerator.close(null);
          } catch (e) {
            console.error("Failed to list imported characters:", e);
          }
        }

        types.sort();
        if (types.length === 0) types.push("Santa");

        // Get currently selected types (array of strings)
        let currentTypes = settings.get_strv("gnomelet-type");
        // Handle case where migration from string might have left it empty or weird, though schema handles default.
        // Let's assume it works or returns default.

        // Ensure we have a set for easier lookup
        let selectedSet = new Set(currentTypes);

        types.forEach((type) => addCharacterTypeRow(type, selectedSet.has(type)));
      },
    );

    // Gnomelet Count Row
    const countRow = new Adw.ActionRow({ title: "Number of Gnomelets" });
    const countSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 1,
        upper: 20,
        step_increment: 1,
      }),
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "gnomelet-count",
      countSpin,
      "value",
      Gio.SettingsBindFlags.DEFAULT,
    );
    countRow.add_suffix(countSpin);
    group.add(countRow);

    // Gnomelet Scale Row
    const scaleRow = new Adw.ActionRow({ title: "Gnomelet Size (px)" });
    const scaleSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 32,
        upper: 256,
        step_increment: 8,
      }),
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "gnomelet-scale",
      scaleSpin,
      "value",
      Gio.SettingsBindFlags.DEFAULT,
    );
    scaleRow.add_suffix(scaleSpin);
    group.add(scaleRow);

    // Jump Power Row
    const jumpRow = new Adw.ActionRow({ title: "Jump Power" });
    const jumpSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 10,
        upper: 50,
        step_increment: 1,
      }),
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "jump-power",
      jumpSpin,
      "value",
      Gio.SettingsBindFlags.DEFAULT,
    );
    jumpRow.add_suffix(jumpSpin);
    group.add(jumpRow);

    // In Front of Maximized (mapped to floor-z-order)
    const zOrderRow = new Adw.ComboRow({
      title: "In Front of Maximized",
      subtitle: "Choose behavior regarding maximized windows",
      model: new Gtk.StringList({
        strings: [
          "Allow (Overlay)",
          "Partial (Behind Focused)",
          "Disallow (Behind Any)",
        ],
      }),
    });

    // Map config strings to index
    const orderMap = {
      allow: 0,
      partial: 1,
      disallow: 2,
    };
    const indexMap = ["allow", "partial", "disallow"];

    // Set initial selection
    let currentOrder = settings.get_string("floor-z-order");
    if (orderMap.hasOwnProperty(currentOrder)) {
      zOrderRow.set_selected(orderMap[currentOrder]);
    } else {
      zOrderRow.set_selected(0); // Default allow
    }

    zOrderRow.connect("notify::selected", () => {
      let idx = zOrderRow.selected;
      if (idx >= 0 && idx < indexMap.length) {
        settings.set_string("floor-z-order", indexMap[idx]);
      }
    });

    group.add(zOrderRow);

    // In Front of Dock (mapped to dock-z-order)
    const dockZOrderRow = new Adw.ActionRow({
      title: "In Front of Dock",
      subtitle:
        'If enabled, gnomelets appear in front of "Dash to Dock (Ubuntu Dock)" or "Dash to Panel"',
    });
    const dockZOrderSwitch = new Gtk.Switch({
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "dock-z-order",
      dockZOrderSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    dockZOrderRow.add_suffix(dockZOrderSwitch);
    group.add(dockZOrderRow);

    // Dock Support
    const dockSupportRow = new Adw.ComboRow({
      title: "Dock Support",
      subtitle: "Select explicit support for a dock extension",
      model: new Gtk.StringList({
        strings: ["None", "Dash to Dock", "Dash to Panel"],
      }),
    });

    const dockSupportMap = ["none", "dash-to-dock", "dash-to-panel"];
    const dockSupportInverseMap = {
      none: 0,
      "dash-to-dock": 1,
      "dash-to-panel": 2,
    };

    let currentDockSupport = settings.get_string("dock-support");
    if (dockSupportInverseMap.hasOwnProperty(currentDockSupport)) {
      dockSupportRow.set_selected(dockSupportInverseMap[currentDockSupport]);
    } else {
      dockSupportRow.set_selected(0); // Default None
    }

    dockSupportRow.connect("notify::selected", () => {
      let idx = dockSupportRow.selected;
      if (idx >= 0 && idx < dockSupportMap.length) {
        settings.set_string("dock-support", dockSupportMap[idx]);
      }
    });

    group.add(dockSupportRow);

    // Allow Interaction
    const interactionRow = new Adw.ActionRow({
      title: "Allow Interaction",
      subtitle: "Enable dragging gnomelets with the mouse",
    });
    const interactionSwitch = new Gtk.Switch({
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "allow-interaction",
      interactionSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    interactionRow.add_suffix(interactionSwitch);
    group.add(interactionRow);

    // Show Indicator
    const indicatorRow = new Adw.ActionRow({
      title: "Show Menu Indicator",
      subtitle: "Show the gnomelet menu in the top bar",
    });
    const indicatorSwitch = new Gtk.Switch({
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "show-indicator",
      indicatorSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    indicatorRow.add_suffix(indicatorSwitch);
    group.add(indicatorRow);

    // Actions Group
    const actionsGroup = new Adw.PreferencesGroup({ title: "Actions" });
    page.add(actionsGroup);

    const respawnRow = new Adw.ActionRow({ title: "Reset State" });
    const respawnButton = new Gtk.Button({
      label: "Respawn Gnomelets",
      valign: Gtk.Align.CENTER,
    });

    respawnButton.connect("clicked", () => {
      // Toggle the boolean value to trigger a change signal
      let current = settings.get_boolean("reset-trigger");
      settings.set_boolean("reset-trigger", !current);
    });

    respawnRow.add_suffix(respawnButton);
    actionsGroup.add(respawnRow);

    const clearMemoryRow = new Adw.ActionRow({
      title: "Clear All Pet Memories",
    });
    const clearMemoryButton = new Gtk.Button({
      label: "Clear Memories",
      valign: Gtk.Align.CENTER,
    });

    clearMemoryButton.connect("clicked", () => {
      try {
        const configs = JSON.parse(settings.get_string("pet-configs") || "{}");
        for (const petId in configs) {
          if (configs[petId].memory) {
            configs[petId].memory = [];
          }
        }
        settings.set_string("pet-configs", JSON.stringify(configs));

        const configManager = new PetConfigManager(settings);
        configManager.clearAllExportedMemories();

        clearMemoryButton.label = "Cleared!";
        setTimeout(() => {
          clearMemoryButton.label = "Clear Memories";
        }, 1500);
      } catch (e) {
        console.error("Failed to clear memories:", e);
      }
    });

    clearMemoryRow.add_suffix(clearMemoryButton);
    actionsGroup.add(clearMemoryRow);

    this._buildMovementPreferences(page, settings);
    this._buildExpressionManager(page, settings, window);
    this._buildSpriteAnimationManager(page, settings);
    this._buildChatPreferences(page, settings);
    this._buildAIPreferences(page, settings);

    this._buildChatHistorySection(page, settings);

    window.add(page);
  }

  _chooseSpriteSheet(window, settings, statusRow, addCharacterTypeRow) {
    const chooser = new Gtk.FileChooserNative({
      title: "Import sprite sheet",
      transient_for: window,
      action: Gtk.FileChooserAction.OPEN,
      accept_label: "Continue",
      cancel_label: "Cancel",
    });
    const filter = new Gtk.FileFilter({ name: "PNG, WebP, or GIF sprite sheet" });
    filter.add_mime_type("image/png");
    filter.add_mime_type("image/webp");
    filter.add_mime_type("image/gif");
    chooser.add_filter(filter);
    chooser.connect("response", (dialog, response) => {
      if (response !== Gtk.ResponseType.ACCEPT) {
        dialog.destroy();
        return;
      }

      const source = dialog.get_file();
      dialog.destroy();
      let pixbuf;
      try {
        pixbuf = GdkPixbuf.Pixbuf.new_from_file(source.get_path());
      } catch (e) {
        statusRow.subtitle = `Could not read sprite sheet: ${e.message}`;
        return;
      }

      const imageWidth = pixbuf.get_width();
      const imageHeight = pixbuf.get_height();
      const columns = Math.min(4, imageWidth);
      const rows = Math.min(4, imageHeight);
      const fields = [
        ["Character name", new Gtk.Entry({
          text: source.get_basename().replace(/\.[^.]+$/, ""),
          hexpand: true,
        })],
        ["Frame width (pixels)", new Gtk.SpinButton({
          adjustment: new Gtk.Adjustment({ lower: 1, upper: imageWidth, step_increment: 1 }),
          value: Math.max(1, Math.floor(imageWidth / columns)),
          numeric: true,
        })],
        ["Frame height (pixels)", new Gtk.SpinButton({
          adjustment: new Gtk.Adjustment({ lower: 1, upper: imageHeight, step_increment: 1 }),
          value: Math.max(1, Math.floor(imageHeight / rows)),
          numeric: true,
        })],
        ["Columns", new Gtk.SpinButton({
          adjustment: new Gtk.Adjustment({ lower: 1, upper: 256, step_increment: 1 }),
          value: columns,
          numeric: true,
        })],
        ["Rows", new Gtk.SpinButton({
          adjustment: new Gtk.Adjustment({ lower: 1, upper: 256, step_increment: 1 }),
          value: rows,
          numeric: true,
        })],
      ];
      const form = new Gtk.Grid({
        column_spacing: 12,
        row_spacing: 8,
        margin_top: 12,
        margin_bottom: 12,
        margin_start: 12,
        margin_end: 12,
      });
      fields.forEach(([label, widget], index) => {
        form.attach(new Gtk.Label({ label, xalign: 0 }), 0, index, 1, 1);
        form.attach(widget, 1, index, 1, 1);
      });

      const nameDialog = new Gtk.Dialog({
        title: `Configure sprite sheet (${imageWidth}×${imageHeight})`,
        transient_for: window,
        modal: true,
      });
      nameDialog.add_button("Cancel", Gtk.ResponseType.CANCEL);
      nameDialog.add_button("Import frames", Gtk.ResponseType.ACCEPT);
      nameDialog.get_content_area().append(form);
      nameDialog.connect("response", (nameWindow, nameResponse) => {
        if (nameResponse !== Gtk.ResponseType.ACCEPT) {
          nameWindow.destroy();
          return;
        }

        const [nameEntry, frameWidthSpin, frameHeightSpin, columnsSpin, rowsSpin] = fields.map((item) => item[1]);
        const typeName = nameEntry.get_text().trim()
          .replace(/[\\/<>:"|?*]+/g, "-")
          .replace(/^\.+|\.+$/g, "");
        const frameWidth = frameWidthSpin.value_as_int;
        const frameHeight = frameHeightSpin.value_as_int;
        const columnCount = columnsSpin.value_as_int;
        const rowCount = rowsSpin.value_as_int;
        if (!typeName || frameWidth * columnCount > imageWidth || frameHeight * rowCount > imageHeight || rowCount * columnCount > 256) {
          statusRow.subtitle = "Check the character name, frame size, and rows/columns";
          nameWindow.destroy();
          return;
        }

        const customRoot = Gio.File.new_for_path(
          GLib.build_filenamev([GLib.get_user_data_dir(), "ai-gnomepets", "characters"]),
        );
        const destinationDir = customRoot.get_child(typeName);
        const bundledCharacterDir = Gio.File.new_for_uri(import.meta.url)
          .get_parent()
          .get_child("images")
          .get_child(typeName);
        if (destinationDir.query_exists(null) || bundledCharacterDir.query_exists(null)) {
          statusRow.subtitle = "That character name already exists";
          nameWindow.destroy();
          return;
        }

        const createdPaths = [];
        try {
          if (!customRoot.query_exists(null)) customRoot.make_directory_with_parents(null);
          destinationDir.make_directory(null);
          for (let row = 0; row < rowCount; row++) {
            for (let column = 0; column < columnCount; column++) {
              const frameIndex = row * columnCount + column;
              const framePath = GLib.build_filenamev([
                destinationDir.get_path(),
                `${frameIndex}.png`,
              ]);
              const frame = pixbuf.new_subpixbuf(
                column * frameWidth,
                row * frameHeight,
                frameWidth,
                frameHeight,
              );
              if (!frame.savev(framePath, "png", [], [])) {
                throw new Error(`Could not write frame ${frameIndex}`);
              }
              createdPaths.push(framePath);
            }
          }

          const sequenceForRow = (row) =>
            Array.from({ length: columnCount }, (_, column) => row * columnCount + column);
          const idleRow = Math.min(1, rowCount - 1);
          const jumpRow = Math.min(2, rowCount - 1);
          const dragRow = Math.min(3, rowCount - 1);
          const walking = sequenceForRow(0);
          const idle = [idleRow * columnCount];
          const jumping = [jumpRow * columnCount];
          const dragging = sequenceForRow(dragRow).slice(0, 2);
          const rowMap = {
            ...DEFAULT_ROW_MAP,
            walking,
            idle,
            jumping,
            falling: jumping,
            dragging: dragging.length ? dragging : walking.slice(0, 2),
            chatting: idle,
            sleeping: idle,
            talking: idle,
            thinking: idle,
            happy: idle,
            coding: walking,
            approval: idle,
            error: idle,
            success: idle,
          };
          setSpriteAnimationConfig(settings, typeName, {
            frameCount: rowCount * columnCount,
            speedTicks: 4,
            rowMap,
          });

          addCharacterTypeRow(typeName, true);
          const selectedTypes = new Set(settings.get_strv("gnomelet-type"));
          selectedTypes.add(typeName);
          settings.set_strv("gnomelet-type", [...selectedTypes]);
          statusRow.subtitle = `${typeName} imported (${rowCount * columnCount} frames)`;
        } catch (e) {
          console.error("Could not import sprite sheet:", e);
          for (const path of createdPaths) {
            try { Gio.File.new_for_path(path).delete(null); } catch (cleanupError) {}
          }
          try { destinationDir.delete(null); } catch (cleanupError) {}
          statusRow.subtitle = e.message;
        }
        nameWindow.destroy();
      });
      nameDialog.present();
    });
    chooser.show();
  }

  _buildMovementPreferences(page, settings) {
    const movementGroup = new Adw.PreferencesGroup({ title: "Movement" });
    page.add(movementGroup);

    const enabledRow = new Adw.ActionRow({
      title: "Random Walking",
      subtitle: "Allow the pets to choose their existing walking behavior",
    });
    const enabledSwitch = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    settings.bind(
      "random-walk-enabled",
      enabledSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    enabledRow.add_suffix(enabledSwitch);
    movementGroup.add(enabledRow);

    const minRow = new Adw.ActionRow({
      title: "Minimum walk interval (seconds)",
      subtitle: "Set both interval values to 0 to keep the current random timing",
    });
    const minSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 0,
        upper: 3600,
        step_increment: 5,
        page_increment: 30,
      }),
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "random-walk-min-interval",
      minSpin,
      "value",
      Gio.SettingsBindFlags.DEFAULT,
    );
    minRow.add_suffix(minSpin);
    movementGroup.add(minRow);

    const maxRow = new Adw.ActionRow({ title: "Maximum walk interval (seconds)" });
    const maxSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 0,
        upper: 3600,
        step_increment: 5,
        page_increment: 30,
      }),
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "random-walk-max-interval",
      maxSpin,
      "value",
      Gio.SettingsBindFlags.DEFAULT,
    );
    maxRow.add_suffix(maxSpin);
    movementGroup.add(maxRow);

    const speedRow = new Adw.ActionRow({ title: "Walk speed" });
    const speedSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 0.25,
        upper: 3.0,
        step_increment: 0.1,
        page_increment: 0.5,
      }),
      digits: 2,
      valign: Gtk.Align.CENTER,
    });
    settings.bind(
      "random-walk-speed",
      speedSpin,
      "value",
      Gio.SettingsBindFlags.DEFAULT,
    );
    speedRow.add_suffix(speedSpin);
    movementGroup.add(speedRow);
  }

  _buildExpressionManager(page, settings, window) {
    const expressionGroup = new Adw.PreferencesGroup({
      title: "Expression Manager",
      description:
        "Static images are separate from animation frames. Use IDs thinking, coding, approval, error, and success for automatic states.",
    });
    page.add(expressionGroup);

    const imagesDir = Gio.File.new_for_uri(import.meta.url)
      .get_parent()
      .get_child("images");
    imagesDir.enumerate_children_async(
      "standard::name,standard::type",
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_DEFAULT,
      null,
      (file, result) => {
        let types = [];
        try {
          const enumerator = file.enumerate_children_finish(result);
          let info;
          while ((info = enumerator.next_file(null))) {
            if (info.get_file_type() === Gio.FileType.DIRECTORY) {
              types.push(info.get_name());
            }
          }
        } catch (e) {
          console.error("Unable to list character image folders:", e);
        }

        const customRoot = Gio.File.new_for_path(
          GLib.build_filenamev([GLib.get_user_data_dir(), "ai-gnomepets", "characters"]),
        );
        if (customRoot.query_exists(null)) {
          try {
            const customEnumerator = customRoot.enumerate_children(
              "standard::name,standard::type",
              Gio.FileQueryInfoFlags.NONE,
              null,
            );
            let customInfo;
            while ((customInfo = customEnumerator.next_file(null))) {
              if (customInfo.get_file_type() === Gio.FileType.DIRECTORY) {
                types.push(customInfo.get_name());
              }
            }
            customEnumerator.close(null);
          } catch (e) {
            console.error("Unable to list imported character folders:", e);
          }
        }

        for (const typeName of [...new Set(types)].sort()) {
          this._buildCharacterExpressionEditor(
            expressionGroup,
            settings,
            typeName,
            window,
          );
        }
      },
    );
  }

  _buildCharacterExpressionEditor(group, settings, characterId, window) {
    let config = ExpressionManager.getCharacterConfig(settings, characterId);
    const characterRow = new Adw.ExpanderRow({
      title: characterId,
      subtitle: `${config.expressions.length} static expression(s)`,
    });
    group.add(characterRow);

    const importRow = new Adw.ActionRow({
      title: "Add expression images",
      subtitle: "Import PNG, WebP, or GIF files",
    });
    const importButton = new Gtk.Button({
      label: "Import images…",
      valign: Gtk.Align.CENTER,
    });
    importRow.add_suffix(importButton);
    characterRow.add_row(importRow);

    const defaultRow = new Adw.ComboRow({ title: "Default idle expression" });
    characterRow.add_row(defaultRow);

    const durationRow = new Adw.ActionRow({
      title: "Default expression duration (seconds)",
      subtitle: "AI requested expressions return to the idle expression afterward",
    });
    const durationSpin = new Gtk.SpinButton({
      adjustment: new Gtk.Adjustment({
        lower: 1,
        upper: 120,
        step_increment: 1,
      }),
      value: config.displayDurationMs / 1000,
      valign: Gtk.Align.CENTER,
    });
    durationSpin.connect("value-changed", () => {
      config.displayDurationMs = durationSpin.value * 1000;
      ExpressionManager.setCharacterConfig(settings, characterId, config);
    });
    durationRow.add_suffix(durationSpin);
    characterRow.add_row(durationRow);

    const updateDefaultChoices = () => {
      const ids = config.expressions.map((item) => item.id);
      const labels = ["Use sprite-sheet idle frame", ...config.expressions.map((item) => `${item.name || item.id} (${item.id})`)];
      defaultRow.model = new Gtk.StringList({ strings: labels });
      const index = ids.indexOf(config.idleExpressionId);
      defaultRow.set_selected(index >= 0 ? index + 1 : 0);
    };

    defaultRow.connect("notify::selected", () => {
      const selected = defaultRow.selected - 1;
      config.idleExpressionId = selected >= 0 ? config.expressions[selected]?.id || "" : "";
      ExpressionManager.setCharacterConfig(settings, characterId, config);
    });

    const addExpressionRow = (expression) => {
      const expressionRow = new Adw.ExpanderRow({
        title: expression.name || expression.id,
        subtitle: `ID: ${expression.id}`,
      });
      const preview = new Gtk.Picture({
        can_shrink: true,
        content_fit: Gtk.ContentFit.CONTAIN,
        width_request: 72,
        height_request: 72,
      });
      preview.set_filename(expression.path);
      const previewRow = new Adw.ActionRow({ title: "Transparent image preview" });
      previewRow.add_prefix(preview);
      expressionRow.add_row(previewRow);

      const nameRow = new Adw.EntryRow({ title: "Custom name" });
      nameRow.set_text(expression.name || "");
      nameRow.connect("changed", () => {
        expression.name = nameRow.get_text().trim() || expression.id;
        expressionRow.title = expression.name;
        ExpressionManager.setCharacterConfig(settings, characterId, config);
        updateDefaultChoices();
      });
      expressionRow.add_row(nameRow);

      const idRow = new Adw.EntryRow({ title: "Expression ID" });
      idRow.set_text(expression.id);
      idRow.connect("changed", () => {
        const nextId = idRow.get_text().trim();
        const duplicate = config.expressions.some(
          (item) => item !== expression && item.id === nextId,
        );
        if (!nextId || duplicate) {
          idRow.set_text(expression.id);
          return;
        }
        const oldId = expression.id;
        expression.id = nextId;
        if (config.idleExpressionId === oldId) config.idleExpressionId = nextId;
        expressionRow.subtitle = `ID: ${nextId}`;
        ExpressionManager.setCharacterConfig(settings, characterId, config);
        updateDefaultChoices();
      });
      expressionRow.add_row(idRow);

      const descriptionRow = new Adw.EntryRow({ title: "Optional description" });
      descriptionRow.set_text(expression.description || "");
      descriptionRow.connect("changed", () => {
        expression.description = descriptionRow.get_text();
        ExpressionManager.setCharacterConfig(settings, characterId, config);
      });
      expressionRow.add_row(descriptionRow);

      const expressionDurationRow = new Adw.ActionRow({
        title: "Display duration (seconds)",
        subtitle: "0 uses the character default",
      });
      const expressionDuration = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({
          lower: 0,
          upper: 120,
          step_increment: 1,
        }),
        value: (Number(expression.durationMs) || 0) / 1000,
        valign: Gtk.Align.CENTER,
      });
      expressionDuration.connect("value-changed", () => {
        expression.durationMs = expressionDuration.value * 1000;
        ExpressionManager.setCharacterConfig(settings, characterId, config);
      });
      expressionDurationRow.add_suffix(expressionDuration);
      expressionRow.add_row(expressionDurationRow);

      const deleteRow = new Adw.ActionRow({ title: "Remove expression" });
      const deleteButton = new Gtk.Button({
        label: "Delete",
        css_classes: ["destructive-action"],
        valign: Gtk.Align.CENTER,
      });
      deleteButton.connect("clicked", () => {
        const index = config.expressions.indexOf(expression);
        if (index >= 0) config.expressions.splice(index, 1);
        if (config.idleExpressionId === expression.id) config.idleExpressionId = "";
        ExpressionManager.setCharacterConfig(settings, characterId, config);
        try {
          Gio.File.new_for_path(expression.path).delete(null);
        } catch (e) {
          console.warn("Could not remove expression image:", e);
        }
        characterRow.remove(expressionRow);
        characterRow.subtitle = `${config.expressions.length} static expression(s)`;
        updateDefaultChoices();
      });
      deleteRow.add_suffix(deleteButton);
      expressionRow.add_row(deleteRow);

      characterRow.add_row(expressionRow);
    };

    for (const expression of config.expressions) addExpressionRow(expression);
    updateDefaultChoices();

    importButton.connect("clicked", () => {
      const chooser = new Gtk.FileChooserNative({
        title: `Add expressions for ${characterId}`,
        transient_for: window,
        action: Gtk.FileChooserAction.OPEN,
        accept_label: "Import",
        cancel_label: "Cancel",
      });
      chooser.set_select_multiple(true);
      const filter = new Gtk.FileFilter({ name: "PNG, WebP, and GIF images" });
      filter.add_mime_type("image/png");
      filter.add_mime_type("image/webp");
      filter.add_mime_type("image/gif");
      chooser.add_filter(filter);
      chooser.connect("response", (dialog, response) => {
        if (response === Gtk.ResponseType.ACCEPT) {
          const files = dialog.get_files();
          const storageDir = Gio.File.new_for_path(getExpressionStorageDirectory());
          try {
            storageDir.make_directory_with_parents(null);
          } catch (e) {
            if (!storageDir.query_exists(null)) {
              console.error("Could not create expression image storage:", e);
              dialog.destroy();
              return;
            }
          }

          for (let i = 0; i < files.get_n_items(); i++) {
            const source = files.get_item(i);
            const basename = source.get_basename();
            const dot = basename.lastIndexOf(".");
            const extension = dot >= 0 ? basename.slice(dot).toLowerCase() : ".png";
            const rawName = dot >= 0 ? basename.slice(0, dot) : basename;
            const idBase = rawName
              .toLowerCase()
              .replace(/[^a-z0-9._-]+/g, "-")
              .replace(/^-+|-+$/g, "") || "expression";
            const id = `${idBase}-${GLib.uuid_string_random().slice(0, 8)}`;
            const path = GLib.build_filenamev([
              getExpressionStorageDirectory(),
              `${GLib.uuid_string_random()}${extension}`,
            ]);
            try {
              source.copy(Gio.File.new_for_path(path), Gio.FileCopyFlags.NONE, null, null);
              const expression = {
                key: GLib.uuid_string_random(),
                id,
                name: rawName,
                path,
                description: "",
                durationMs: 0,
              };
              config.expressions.push(expression);
              addExpressionRow(expression);
            } catch (e) {
              console.error(`Could not import ${basename}:`, e);
            }
          }
          ExpressionManager.setCharacterConfig(settings, characterId, config);
          characterRow.subtitle = `${config.expressions.length} static expression(s)`;
          updateDefaultChoices();
        }
        dialog.destroy();
      });
      chooser.show();
    });
  }

  _buildSpriteAnimationManager(page, settings) {
    const animationGroup = new Adw.PreferencesGroup({
      title: "Sprite-sheet Animation",
      description:
        "Frame maps stay separate from the static Expression Manager. Frame indices start at 0.",
    });
    page.add(animationGroup);

    const types = new Set();
    const addDirectoryTypes = (directory) => {
      if (!directory.query_exists(null)) return;
      try {
        const enumerator = directory.enumerate_children(
          "standard::name,standard::type",
          Gio.FileQueryInfoFlags.NONE,
          null,
        );
        let info;
        while ((info = enumerator.next_file(null))) {
          if (info.get_file_type() === Gio.FileType.DIRECTORY) types.add(info.get_name());
        }
        enumerator.close(null);
      } catch (e) {
        console.error("Could not list animation character folders:", e);
      }
    };

    const bundledRoot = Gio.File.new_for_uri(import.meta.url)
      .get_parent()
      .get_child("images");
    const customRoot = Gio.File.new_for_path(
      GLib.build_filenamev([GLib.get_user_data_dir(), "ai-gnomepets", "characters"]),
    );
    addDirectoryTypes(bundledRoot);
    addDirectoryTypes(customRoot);

    for (const characterId of [...types].sort()) {
      const config = getSpriteAnimationConfig(settings, characterId);
      const characterRow = new Adw.ExpanderRow({
        title: characterId,
        subtitle: `${config.frameCount} frames · ${config.speedTicks} ticks per frame`,
      });
      animationGroup.add(characterRow);

      const frameCountRow = new Adw.ActionRow({
        title: "Available frame count",
        subtitle: `${config.frameCount} frames imported for this character`,
      });
      characterRow.add_row(frameCountRow);

      const speedRow = new Adw.ActionRow({
        title: "Animation speed",
        subtitle: "Number of 50 ms updates per frame",
      });
      const speedSpin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({
          lower: 1,
          upper: 60,
          step_increment: 1,
        }),
        value: config.speedTicks,
        valign: Gtk.Align.CENTER,
      });
      speedSpin.connect("value-changed", () => {
        config.speedTicks = speedSpin.value_as_int;
        characterRow.subtitle = `${config.frameCount} frames · ${config.speedTicks} ticks per frame`;
        setSpriteAnimationConfig(settings, characterId, config);
      });
      speedRow.add_suffix(speedSpin);
      characterRow.add_row(speedRow);

      for (const state of ANIMATION_STATES) {
        const row = new Adw.EntryRow({
          title: `${state} frame indices`,
        });
        row.set_text((config.rowMap[state] || []).join(", "));
        row.connect("changed", () => {
          const parsed = row.get_text()
            .split(",")
            .map((value) => Number.parseInt(value.trim(), 10))
            .filter((value) => Number.isInteger(value) && value >= 0 && value < config.frameCount);
          config.rowMap[state] = [...new Set(parsed)];
          setSpriteAnimationConfig(settings, characterId, config);
        });
        characterRow.add_row(row);
      }
    }
  }

  _buildChatPreferences(page, settings) {
    const chatGroup = new Adw.PreferencesGroup({ title: "Chat and Memory" });
    page.add(chatGroup);

    const saveHistoryRow = new Adw.ActionRow({
      title: "Save chat history",
      subtitle: "Keep owner conversations across Shell restarts; off by default",
    });
    const saveHistorySwitch = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    settings.bind(
      "save-chat-history",
      saveHistorySwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    saveHistoryRow.add_suffix(saveHistorySwitch);
    chatGroup.add(saveHistoryRow);

    const rememberRow = new Adw.ActionRow({
      title: "Remember conversations",
      subtitle: "Allow saved conversation messages to become long-term pet memory; off by default",
    });
    const rememberSwitch = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    settings.bind(
      "remember-conversations",
      rememberSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    rememberRow.add_suffix(rememberSwitch);
    chatGroup.add(rememberRow);

    const clearHistoryRow = new Adw.ActionRow({
      title: "Clear saved chat history",
      subtitle: "Delete the stored owner chat history",
    });
    const clearHistoryButton = new Gtk.Button({
      label: "Clear",
      valign: Gtk.Align.CENTER,
    });
    clearHistoryButton.connect("clicked", () => {
      settings.set_string("conversation-history", "{}");
      clearHistoryButton.label = "Cleared";
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
        clearHistoryButton.label = "Clear";
        return GLib.SOURCE_REMOVE;
      });
    });
    clearHistoryRow.add_suffix(clearHistoryButton);
    chatGroup.add(clearHistoryRow);
  }

  _buildAIPreferences(page, settings) {
    const aiGroup = new Adw.PreferencesGroup({ title: "AI Configuration" });
    page.add(aiGroup);

    const enableAI = new Adw.ActionRow({
      title: "Enable AI",
      subtitle: "Enable AI-powered pet conversations",
    });
    const enableAISwitch = new Gtk.Switch({ valign: Gtk.Align.CENTER });
    settings.bind(
      "ai-enabled",
      enableAISwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    enableAI.add_suffix(enableAISwitch);
    aiGroup.add(enableAI);

    const providerRow = new Adw.ComboRow({
      title: "AI Provider",
      subtitle: "Select your AI service provider",
      model: new Gtk.StringList({
        strings: [
          "OpenAI",
          "Anthropic",
          "Google",
          "Ollama (本地)",
          "LM Studio (本地)",
          "Azure OpenAI",
          "自定义 (兼容OpenAI)",
        ],
      }),
    });
    const providerMap = {
      openai: 0,
      anthropic: 1,
      google: 2,
      ollama: 3,
      lmstudio: 4,
      azure: 5,
      custom: 6,
    };
    const providerInverseMap = {
      0: "openai",
      1: "anthropic",
      2: "google",
      3: "ollama",
      4: "lmstudio",
      5: "azure",
      6: "custom",
    };
    let currentProvider = settings.get_string("ai-provider");
    providerRow.set_selected(providerMap[currentProvider] || 0);
    providerRow.connect("notify::selected", () => {
      settings.set_string(
        "ai-provider",
        providerInverseMap[providerRow.selected],
      );
      ollamaModelsRow.visible = providerRow.selected === providerMap.ollama;
      ollamaStatusRow.visible = providerRow.selected === providerMap.ollama;
    });
    aiGroup.add(providerRow);

    const apiKeyRow = new Adw.ActionRow({ title: "API Key" });
    const apiKeyEntry = new Gtk.Entry({
      placeholder_text: "Enter your API key",
      visibility: false,
      valign: Gtk.Align.CENTER,
      width_chars: 30,
    });
    apiKeyEntry.set_text(settings.get_string("ai-api-key"));
    apiKeyEntry.connect("changed", () => {
      settings.set_string("ai-api-key", apiKeyEntry.get_text());
    });
    apiKeyRow.add_suffix(apiKeyEntry);
    aiGroup.add(apiKeyRow);

    const modelRow = new Adw.ActionRow({ title: "Model" });
    const modelEntry = new Gtk.Entry({
      placeholder_text: "e.g., gpt-3.5-turbo",
      text: settings.get_string("ai-model"),
      valign: Gtk.Align.CENTER,
      width_chars: 25,
    });
    modelEntry.connect("changed", () => {
      settings.set_string("ai-model", modelEntry.get_text());
    });
    modelRow.add_suffix(modelEntry);
    aiGroup.add(modelRow);

    const baseUrlRow = new Adw.ActionRow({ title: "API Base URL" });
    const baseUrlEntry = new Gtk.Entry({
      placeholder_text: "如: http://localhost:11434 (Ollama)",
      text: settings.get_string("ai-base-url"),
      valign: Gtk.Align.CENTER,
      width_chars: 35,
    });
    baseUrlEntry.connect("changed", () => {
      settings.set_string("ai-base-url", baseUrlEntry.get_text());
    });
    baseUrlRow.add_suffix(baseUrlEntry);
    aiGroup.add(baseUrlRow);

    const ollamaModels = new Gtk.StringList({ strings: [] });
    const ollamaModelsRow = new Adw.ComboRow({
      title: "Installed Ollama Model",
      model: ollamaModels,
      visible: currentProvider === "ollama",
    });
    ollamaModelsRow.connect("notify::selected", () => {
      const selectedIndex = ollamaModelsRow.selected;
      if (selectedIndex < 0 || selectedIndex >= ollamaModels.get_n_items()) return;
      const selected = ollamaModels.get_string(selectedIndex);
      if (selected) {
        settings.set_string("ai-model", selected);
        modelEntry.set_text(selected);
      }
    });
    aiGroup.add(ollamaModelsRow);

    const ollamaStatusRow = new Adw.ActionRow({
      title: "Ollama connection",
      subtitle: "Refresh to check the local server and installed models",
      visible: currentProvider === "ollama",
    });
    const ollamaStatusLabel = new Gtk.Label({
      label: "Not checked",
      valign: Gtk.Align.CENTER,
    });
    const ollamaRefreshButton = new Gtk.Button({
      label: "Refresh",
      valign: Gtk.Align.CENTER,
    });
    ollamaStatusRow.add_suffix(ollamaStatusLabel);
    ollamaStatusRow.add_suffix(ollamaRefreshButton);
    aiGroup.add(ollamaStatusRow);

    const refreshOllamaModels = async () => {
      ollamaRefreshButton.sensitive = false;
      ollamaStatusLabel.set_label("Checking…");
      try {
        const { AIService } = await import("./ai-service.js");
        const service = new AIService(settings);
        const status = await service.getOllamaStatus();
        if (!status.connected) {
          ollamaStatusLabel.set_label("Offline");
          ollamaStatusRow.subtitle = status.error || "Ollama is unavailable";
          return;
        }

        const result = await service.listOllamaModels();
        if (!result.success) {
          ollamaStatusLabel.set_label("Connected");
          ollamaStatusRow.subtitle = result.error || "Could not read models";
          return;
        }

        ollamaStatusLabel.set_label(`Connected · ${status.version}`);
        ollamaStatusRow.subtitle = `${result.models.length} installed model(s)`;
        ollamaModels.splice(0, ollamaModels.get_n_items(), result.models);
        const selected = result.models.indexOf(settings.get_string("ai-model"));
        if (result.models.length > 0) {
          ollamaModelsRow.set_selected(selected >= 0 ? selected : 0);
          if (selected < 0) {
            settings.set_string("ai-model", result.models[0]);
            modelEntry.set_text(result.models[0]);
          }
        }
      } catch (e) {
        ollamaStatusLabel.set_label("Unavailable");
        ollamaStatusRow.subtitle = e.message;
      } finally {
        ollamaRefreshButton.sensitive = true;
      }
    };

    ollamaRefreshButton.connect("clicked", refreshOllamaModels);
    if (currentProvider === "ollama") {
      refreshOllamaModels();
      const pollId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
        if (settings.get_string("ai-provider") === "ollama") {
          refreshOllamaModels();
        }
        return GLib.SOURCE_CONTINUE;
      });
      let closeRequestId = 0;
      closeRequestId = window.connect("close-request", () => {
        if (pollId) GLib.source_remove(pollId);
        if (closeRequestId) window.disconnect(closeRequestId);
        return false;
      });
    }

    const testRow = new Adw.ActionRow({ title: "Test AI Connection" });
    const testButton = new Gtk.Button({
      label: "Test",
      valign: Gtk.Align.CENTER,
    });
    const testStatusLabel = new Gtk.Label({
      label: "",
      valign: Gtk.Align.CENTER,
    });
    testRow.add_suffix(testButton);
    testRow.add_suffix(testStatusLabel);
    aiGroup.add(testRow);

    testButton.connect("clicked", async () => {
      testButton.label = "Testing...";
      testButton.sensitive = false;
      testStatusLabel.set_label("");

      try {
        const apiKey = settings.get_string("ai-api-key");
        const provider = settings.get_string("ai-provider");
        const model = settings.get_string("ai-model");
        const baseUrl = settings.get_string("ai-base-url");

        if (!apiKey && provider !== "ollama" && provider !== "lmstudio") {
          testStatusLabel.set_label("❌ No API Key");
          testButton.label = "Test";
          testButton.sensitive = true;
          return;
        }

        const result = await this._testAIConnection(
          provider,
          model,
          apiKey,
          baseUrl,
        );
        if (result.success) {
          testStatusLabel.set_label("✅ Connected!");
        } else {
          testStatusLabel.set_label(`❌ ${result.error}`);
        }
      } catch (e) {
        testStatusLabel.set_label(`❌ ${e.message}`);
      }

      testButton.label = "Test";
      testButton.sensitive = true;
    });

    this._buildPetConfigSection(page, settings);
  }

  async _testAIConnection(provider, model, apiKey, baseUrl) {
    const { AIService } = await import("./ai-service.js");
    const testSettings = {
      get_string: (key) => {
        if (key === "ai-provider") return provider;
        if (key === "ai-model") return model;
        if (key === "ai-api-key") return apiKey;
        if (key === "ai-base-url") return baseUrl;
        return "";
      },
    };

    const aiService = new AIService(testSettings);
    return await aiService.testChat(
      'Hello! Say "Hi" if you can hear me.',
      'You are a helpful AI assistant. Reply with just "Hi!"',
    );
  }

  _buildPetConfigSection(page, settings) {
    const petGroup = new Adw.PreferencesGroup({ title: "Pet Personalities" });
    page.add(petGroup);

    const expander = new Adw.ExpanderRow({
      title: "Configure Pet Personalities",
      subtitle: "Set unique personalities for each pet",
    });
    petGroup.add(expander);

    this._loadPetConfigs(settings, expander);
  }

  _loadPetConfigs(settings, expander) {
    try {
      const configs = JSON.parse(settings.get_string("pet-configs") || "{}");
      let petIndex = 0;

      const loadNextPet = () => {
        if (petIndex >= settings.get_int("gnomelet-count")) return;

        const petId = `pet_${petIndex}`;
        const config = configs[petId] || {
          name: `Pet ${petIndex + 1}`,
          personality: "friendly",
          background: "",
          systemPrompt: "",
          size: 1.0,
          opacity: 255,
        };

        const petCard = new Adw.PreferencesGroup({ title: config.name });

        const nameRow = new Adw.ActionRow({ title: "Name" });
        const nameEntry = new Gtk.Entry({
          text: config.name,
          valign: Gtk.Align.CENTER,
        });
        nameEntry.connect("changed", () => {
          config.name = nameEntry.get_text();
          petCard.title = config.name;
          this._savePetConfig(settings, petId, config);
        });
        nameRow.add_suffix(nameEntry);
        petCard.add(nameRow);

        const personalityRow = new Adw.ActionRow({ title: "Personality" });
        const personalityEntry = new Gtk.Entry({
          text: config.personality || "",
          placeholder_text: "e.g., friendly, shy, playful",
          valign: Gtk.Align.CENTER,
        });
        personalityEntry.connect("changed", () => {
          config.personality = personalityEntry.get_text();
          this._savePetConfig(settings, petId, config);
        });
        personalityRow.add_suffix(personalityEntry);
        petCard.add(personalityRow);

        const backgroundRow = new Adw.ActionRow({ title: "Background" });
        const backgroundEntry = new Gtk.Entry({
          text: config.background || "",
          placeholder_text: "Brief backstory for the pet",
          valign: Gtk.Align.CENTER,
        });
        backgroundEntry.connect("changed", () => {
          config.background = backgroundEntry.get_text();
          this._savePetConfig(settings, petId, config);
        });
        backgroundRow.add_suffix(backgroundEntry);
        petCard.add(backgroundRow);

        const promptRow = new Adw.ActionRow({
          title: "Custom system prompt",
          subtitle: "Extra character instructions sent with each AI request",
        });
        const promptView = new Gtk.TextView({
          wrap_mode: Gtk.WrapMode.WORD_CHAR,
          height_request: 96,
          width_request: 280,
        });
        promptView.buffer.text = config.systemPrompt || "";
        promptView.buffer.connect("changed", () => {
          config.systemPrompt = promptView.buffer.text;
          this._savePetConfig(settings, petId, config);
        });
        const promptScroll = new Gtk.ScrolledWindow({
          min_content_height: 96,
          child: promptView,
          valign: Gtk.Align.CENTER,
        });
        promptRow.add_suffix(promptScroll);
        petCard.add(promptRow);

        const sizeRow = new Adw.ActionRow({ title: "Character size multiplier" });
        const sizeSpin = new Gtk.SpinButton({
          adjustment: new Gtk.Adjustment({
            lower: 0.25,
            upper: 3.0,
            step_increment: 0.1,
          }),
          digits: 2,
          value: Number(config.size) || 1.0,
          valign: Gtk.Align.CENTER,
        });
        sizeSpin.connect("value-changed", () => {
          config.size = sizeSpin.value;
          this._savePetConfig(settings, petId, config);
        });
        sizeRow.add_suffix(sizeSpin);
        petCard.add(sizeRow);

        const opacityRow = new Adw.ActionRow({ title: "Character opacity" });
        const opacitySpin = new Gtk.SpinButton({
          adjustment: new Gtk.Adjustment({
            lower: 0,
            upper: 255,
            step_increment: 5,
          }),
          value: Number(config.opacity ?? 255),
          valign: Gtk.Align.CENTER,
        });
        opacitySpin.connect("value-changed", () => {
          config.opacity = opacitySpin.value_as_int;
          this._savePetConfig(settings, petId, config);
        });
        opacityRow.add_suffix(opacitySpin);
        petCard.add(opacityRow);

        expander.add_row(petCard);
        petIndex++;
        loadNextPet();
      };

      loadNextPet();
    } catch (e) {
      console.error("Failed to load pet configs:", e);
    }
  }

  _savePetConfig(settings, petId, config) {
    try {
      const configs = JSON.parse(settings.get_string("pet-configs") || "{}");
      configs[petId] = config;
      settings.set_string("pet-configs", JSON.stringify(configs));
    } catch (e) {
      console.error("Failed to save pet config:", e);
    }
  }

  _buildChatHistorySection(page, settings) {
    const configManager = new PetConfigManager(settings);

    const chatGroup = new Adw.PreferencesGroup({ title: "Chat History" });
    page.add(chatGroup);

    const conversations = configManager.getAllPetPairConversations();

    if (conversations.length === 0) {
      const emptyRow = new Adw.ActionRow({
        title: "No conversations yet",
        subtitle: "Pet-to-pet conversations will appear here",
      });
      chatGroup.add(emptyRow);
      return;
    }

    for (const conv of conversations) {
      const score = configManager.calculateRelationshipScore(
        conv.pet1,
        conv.pet2,
      );
      const relationship = configManager.getRelationshipLevel(score);

      const expander = new Adw.ExpanderRow({
        title: `${conv.pet1Name} ↔ ${conv.pet2Name}`,
        subtitle: `${relationship.emoji} ${relationship.level} (${score}分)`,
      });
      chatGroup.add(expander);

      // 用Gtk.ListBox展示聊天气泡
      const messagesList = new Gtk.ListBox();
      messagesList.set_selection_mode(Gtk.SelectionMode.NONE);
      expander.add_row(messagesList);

      for (let i = 0; i < conv.memories.length; i++) {
        const memory = conv.memories[i];
        const speaker = memory.senderName || conv.pet1Name;
        const isFromPet1 = speaker === conv.pet1Name;

        const timestamp = new Date(memory.timestamp);
        // const timeStr = timestamp.toLocaleString();
        const timeStr = timestamp.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        const dateStr = timestamp.toLocaleDateString();

        // 外层Box用于左右对齐
        const rowBox = new Gtk.Box({
          orientation: Gtk.Orientation.HORIZONTAL,
          halign: isFromPet1 ? Gtk.Align.END : Gtk.Align.START,
          margin_top: 6,
          margin_bottom: 6,
          margin_start: 12,
          margin_end: 12,
        });

        // 气泡内容
        const bubble = new Gtk.Box({
          orientation: Gtk.Orientation.VERTICAL,
          css_classes: [isFromPet1 ? "bubble-sent" : "bubble-received"],
          margin_top: 2,
          margin_bottom: 2,
          margin_start: 8,
          margin_end: 8,
        });
        const label = new Gtk.Label({
          label: memory.content,
          wrap: true,
          xalign: isFromPet1 ? 1 : 0,
        });
        label.set_halign(isFromPet1 ? Gtk.Align.END : Gtk.Align.START);
        // label.set_max_width_chars(36); // 控制气泡宽度
        // label.set_line_wrap(true);
        bubble.append(label);

        const meta = new Gtk.Label({
          label: `${speaker}  ${dateStr} ${timeStr}`,
          css_classes: ["bubble-meta"],
          xalign: isFromPet1 ? 1 : 0,
          wrap: false,
        });
        meta.set_halign(isFromPet1 ? Gtk.Align.END : Gtk.Align.START);
        bubble.append(meta);
        rowBox.append(bubble);
        const listRow = new Gtk.ListBoxRow();
        listRow.set_child(rowBox);
        messagesList.append(listRow);
      }
    }
  }
}
