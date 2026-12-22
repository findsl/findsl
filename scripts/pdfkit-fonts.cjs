// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

// PDFKit 0.21 lädt die 14 Standardfonts sonst zur Laufzeit relativ zum
// Bundle. Statische Importe halten das CLI auch als einzelne Datei nutzbar.
// Wie pdfmake den CommonJS-Einstieg verwenden, damit die Registrierung
// dieselbe PDFKit-Instanz erreicht.
require('pdfkit').registerStdFonts(
    require('pdfkit/standard-fonts/Courier'),
    require('pdfkit/standard-fonts/CourierBold'),
    require('pdfkit/standard-fonts/CourierBoldOblique'),
    require('pdfkit/standard-fonts/CourierOblique'),
    require('pdfkit/standard-fonts/Helvetica'),
    require('pdfkit/standard-fonts/HelveticaBold'),
    require('pdfkit/standard-fonts/HelveticaBoldOblique'),
    require('pdfkit/standard-fonts/HelveticaOblique'),
    require('pdfkit/standard-fonts/Symbol'),
    require('pdfkit/standard-fonts/TimesBold'),
    require('pdfkit/standard-fonts/TimesBoldItalic'),
    require('pdfkit/standard-fonts/TimesItalic'),
    require('pdfkit/standard-fonts/TimesRoman'),
    require('pdfkit/standard-fonts/ZapfDingbats'),
);
