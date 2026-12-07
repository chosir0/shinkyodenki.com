$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.IO.Compression

function Read-Part($archive, $name) {
    $entry = $archive.GetEntry($name)
    if ($null -eq $entry) { return }
    $reader = [IO.StreamReader]::new($entry.Open())
    try { return [xml]$reader.ReadToEnd() }
    finally { $reader.Dispose() }
}

$editing = [bool]$env:SHELF_RENTALS_EDIT
$stream = [IO.File]::Open($env:SHELF_RENTALS_WORKBOOK, 'Open', 'Read', 'ReadWrite')
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, 'Read', $true)
    try {
        $workbook = Read-Part $archive 'xl/workbook.xml'
        $sheet = $workbook.workbook.sheets.sheet | Where-Object name -eq $env:SHELF_RENTALS_SHEET
        if ($null -eq $sheet) { throw 'Missing schedule worksheet.' }
        $rid = $sheet.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
        $rels = Read-Part $archive 'xl/_rels/workbook.xml.rels'
        $target = ($rels.Relationships.Relationship | Where-Object Id -eq $rid).Target
        $part = [uri]::new([uri]'https://local.invalid/xl/workbook.xml', $target).AbsolutePath.TrimStart('/')
        $table = Read-Part $archive $part
        if ($editing) {
            $edits = Get-Content -LiteralPath $env:SHELF_RENTALS_EDIT -Encoding UTF8 -Raw | ConvertFrom-Json
            $sheetData = $table.worksheet.sheetData
            $rowIndex = @{}
            foreach ($existing in $sheetData.row) { $rowIndex[[int]$existing.r] = $existing }
            $styleRow = $rowIndex[43].CloneNode($true)
            $ns = $table.DocumentElement.NamespaceURI
            $lastRow = 43
            foreach ($edit in $edits) {
            $number = [int]$edit.row
            if ($number -gt 1048576) { throw 'Excel row limit exceeded.' }
            $lastRow = [Math]::Max($lastRow, $number)
            $row = $rowIndex[$number]
            if ($number -gt 43 -and ($null -eq $row -or -not ($row.c | Where-Object r -eq ('A' + $number)))) {
                $newRow = $styleRow.CloneNode($true)
                $newRow.SetAttribute('r', [string]$number)
                foreach ($cloneCell in @($newRow.c)) {
                    $cloneCell.SetAttribute('r', ($cloneCell.r -replace '43$', [string]$number))
                    foreach ($child in @($cloneCell.ChildNodes)) { [void]$cloneCell.RemoveChild($child) }
                    $cloneCell.RemoveAttribute('t')
                }
                if ($null -ne $row) { [void]$sheetData.ReplaceChild($newRow, $row) }
                else { [void]$sheetData.AppendChild($newRow) }
                $row = $newRow
            }
            foreach ($column in 'A','B','C','D','E','F','G','H') {
                $address = $column + $edit.row
                $cell = $row.c | Where-Object r -eq $address
                if ($null -eq $cell) { throw ('Missing formatted cell ' + $address) }
                foreach ($child in @($cell.ChildNodes)) { [void]$cell.RemoveChild($child) }
                $cell.RemoveAttribute('t')
                $value = $edit.cells.$column
                if ($null -eq $value -or $value -eq '') { continue }
                if ($column -in 'D','E') {
                    $node = $table.CreateElement('v', $ns)
                    $node.InnerText = [string]$value
                    [void]$cell.AppendChild($node)
                } else {
                    $cell.SetAttribute('t', 'inlineStr')
                    $inline = $table.CreateElement('is', $ns)
                    $text = $table.CreateElement('t', $ns)
                    $text.InnerText = [string]$value
                    [void]$inline.AppendChild($text)
                    [void]$cell.AppendChild($inline)
                }
            }
            }
            if ($lastRow -gt 43) {
                $ranges = @($table.worksheet.conditionalFormatting) + @($table.worksheet.dataValidations.dataValidation)
                foreach ($range in $ranges) {
                    if ($range -is [Xml.XmlElement] -and $range.HasAttribute('sqref')) {
                        $reference = $range.GetAttribute('sqref')
                        $range.SetAttribute('sqref', ($reference -replace '(?<=:[A-Z])43(?= |$)|(?<=:[A-Z]{2})43(?= |$)', [string]$lastRow))
                    }
                }
            }
            # Repack all entries so ZIP headers and data descriptors are written consistently.
            $temporary = $env:SHELF_RENTALS_WORKBOOK + '.repack'
            try {
                $output = [IO.File]::Open($temporary, 'CreateNew')
                try {
                    $package = [IO.Compression.ZipArchive]::new($output, 'Create', $true)
                    try {
                        $encoding = [Text.UTF8Encoding]::new($false)
                        foreach ($entry in $archive.Entries) {
                            $replacement = $package.CreateEntry($entry.FullName)
                            $replacement.LastWriteTime = $entry.LastWriteTime
                            $destination = $replacement.Open()
                            try {
                                if ($entry.FullName -eq $part) {
                                    $bytes = $encoding.GetBytes($table.OuterXml)
                                    $destination.Write($bytes, 0, $bytes.Length)
                                } else {
                                    $input = $entry.Open()
                                    try { $input.CopyTo($destination) } finally { $input.Dispose() }
                                }
                            } finally { $destination.Dispose() }
                        }
                    } finally { $package.Dispose() }
                } finally { $output.Dispose() }
                $archive.Dispose()
                $stream.Dispose()
                [IO.File]::Copy($temporary, $env:SHELF_RENTALS_WORKBOOK, $true)
            } finally { [IO.File]::Delete($temporary) }
            return
        }
        $strings = @((Read-Part $archive 'xl/sharedStrings.xml').sst.si | ForEach-Object { $_.InnerText })
        $rows = @(foreach ($row in $table.worksheet.sheetData.row) {
            if ([int]$row.r -lt 8) { continue }
            $values = @{}
            foreach ($cell in $row.c) {
                if ($cell.r -notmatch '^([A-H])\d+$') { continue }
                $column = $Matches[1]
                $values[$column] = [string]$(switch ($cell.t) {
                    's' { $strings[[int]$cell.v] }
                    'inlineStr' { $cell.is.InnerText }
                    default { $cell.v }
                })
            }
            [pscustomobject]@{ row = [int]$row.r; cells = $values }
        })
        ConvertTo-Json -InputObject $rows -Depth 5 -Compress
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
