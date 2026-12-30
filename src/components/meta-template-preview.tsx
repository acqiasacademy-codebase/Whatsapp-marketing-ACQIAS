import { ExternalLink, FileText, Image as ImageIcon, Phone, Video } from "lucide-react";

type MetaButton = {
  type?: string;
  text?: string;
  url?: string;
  phone_number?: string;
};

type MetaTemplateComponent = {
  type?: string;
  format?: string;
  text?: string;
  buttons?: MetaButton[];
};

export function MetaTemplatePreview({
  components,
  bodyText,
  headerMediaPreviewUrl,
  headerMediaFileName,
}: {
  components: MetaTemplateComponent[];
  bodyText?: string;
  headerMediaPreviewUrl?: string;
  headerMediaFileName?: string;
}) {
  const header = components.find((component) => component.type === "HEADER");
  const footer = components.find((component) => component.type === "FOOTER");
  const buttonsComponent = components.find((component) => component.type === "BUTTONS");
  const buttons = Array.isArray(buttonsComponent?.buttons) ? buttonsComponent.buttons : [];
  const format = String(header?.format || "").toUpperCase();

  return (
    <div className="bd-meta-template-preview" aria-label="Synced Meta message template preview">
      {header && (format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT") && (
        <div className="bd-meta-template-media bd-meta-template-media-preview">
          {headerMediaPreviewUrl && format === "IMAGE" ? <img src={headerMediaPreviewUrl} alt="Campaign image header preview" />
            : headerMediaPreviewUrl && format === "VIDEO" ? <video src={headerMediaPreviewUrl} controls playsInline preload="metadata" />
              : headerMediaPreviewUrl && format === "DOCUMENT" ? <iframe src={headerMediaPreviewUrl} title="PDF header preview" />
                : format === "DOCUMENT" ? <FileText size={26} />
                : format === "VIDEO" ? <Video size={26} /> : <ImageIcon size={26} />}
          <div><strong>{format.charAt(0) + format.slice(1).toLowerCase()} header</strong><span>{headerMediaFileName || (headerMediaPreviewUrl ? "Selected media preview" : "Choose the media file for this campaign")}</span></div>
        </div>
      )}
      {header?.text && <div className="bd-meta-template-header-text">{header.text}</div>}
      <div className="bd-meta-template-body">{bodyText || components.find((component) => component.type === "BODY")?.text || "No text body available."}</div>
      {footer?.text && <div className="bd-meta-template-footer">{footer.text}</div>}
      {buttons.length > 0 && (
        <div className="bd-meta-template-buttons">
          {buttons.map((button, index) => {
            const type = String(button.type || "").toUpperCase();
            const Icon = type === "PHONE_NUMBER" ? Phone : type === "URL" ? ExternalLink : undefined;
            const destination = type === "URL" ? button.url : type === "PHONE_NUMBER" ? button.phone_number : "";
            return <div className="bd-meta-template-button" key={`${index}-${button.text || type}`}>{Icon ? <Icon size={13} /> : null}<span>{button.text || (type === "QUICK_REPLY" ? "Quick reply" : "Template button")}{destination && <small>{destination}</small>}</span></div>;
          })}
        </div>
      )}
    </div>
  );
}
