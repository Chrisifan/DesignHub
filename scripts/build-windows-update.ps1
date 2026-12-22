# Build only a Squirrel release package. Never invoke the Setup bootstrapper path.
param(
  [string]$AppDirectory = 'out/Formelier-win32-x64',
  [string]$OutputDirectory = 'out/make/squirrel.windows/x64'
)
$ErrorActionPreference = 'Stop'
if ($env:DESIGNHUB_UPDATE_CHANNEL -ne 'test' -or $env:DESIGNHUB_UPDATE_ONLY -ne 'true') {
  throw 'UPDATE_ONLY_REQUIRES_WINDOWS_TEST_CHANNEL'
}
$version = $env:DESIGNHUB_BUILD_VERSION
if ($version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw 'INVALID_BUILD_VERSION' }
$app = (Resolve-Path -LiteralPath $AppDirectory).Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
$vendor = (& node -p "require('node:path').join(require('node:path').dirname(require.resolve('electron-winstaller/package.json')), 'vendor')").Trim()
if ($LASTEXITCODE -ne 0) { throw 'WINSTALLER_NOT_FOUND' }
if (Test-Path -LiteralPath $output) { throw 'UPDATE_OUTPUT_ALREADY_EXISTS' }
$work = Join-Path ([IO.Path]::GetTempPath()) ('formelier-update-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work, $output | Out-Null
try {
  $stagedApp = Join-Path $work 'app'
  Copy-Item -LiteralPath $app -Destination $stagedApp -Recurse
  $updater = Join-Path $stagedApp 'Squirrel.exe'
  Copy-Item -LiteralPath (Join-Path $vendor 'Squirrel.exe') -Destination $updater
  & (Join-Path $vendor 'rcedit.exe') $updater --set-icon ([IO.Path]::GetFullPath('build/icons/formelier.ico'))
  if ($LASTEXITCODE -ne 0) { throw 'UPDATER_ICON_FAILED' }

  $base = $env:DESIGNHUB_UPDATE_BASE_URL.TrimEnd('/')
  $specPath = Join-Path $work 'formelier.nuspec'
  $settings = [Xml.XmlWriterSettings]::new()
  $settings.Indent = $true
  $settings.Encoding = [Text.UTF8Encoding]::new($false)
  $writer = [Xml.XmlWriter]::Create($specPath, $settings)
  try {
    $writer.WriteStartDocument()
    $writer.WriteStartElement('package', 'http://schemas.microsoft.com/packaging/2010/07/nuspec.xsd')
    $writer.WriteStartElement('metadata')
    $metadata = [ordered]@{
      id = 'formelier'; title = 'Formelier'; version = $version; authors = 'Formelier'; owners = 'Formelier'
      iconUrl = "$base/formelier.ico"; requireLicenseAcceptance = 'false'; description = 'Formelier desktop design workspace.'
    }
    foreach ($field in $metadata.GetEnumerator()) { $writer.WriteElementString($field.Key, [string]$field.Value) }
    $writer.WriteEndElement()
    $writer.WriteStartElement('files')
    # Keep the packaged runtime intact, including native libraries and license files.
    foreach ($entry in Get-ChildItem -LiteralPath $stagedApp) {
      $writer.WriteStartElement('file')
      $writer.WriteAttributeString('src', $(if ($entry.PSIsContainer) { "$($entry.Name)\**" } else { $entry.Name }))
      # Exact source files require an explicit target filename. NuGet otherwise
      # treats lib\net45 as a file part, conflicting with all nested contents.
      $writer.WriteAttributeString('target', "lib\net45\$($entry.Name)")
      $writer.WriteEndElement()
    }
    $writer.WriteEndElement()
    $writer.WriteEndElement()
    $writer.WriteEndDocument()
  } finally { $writer.Dispose() }
  & (Join-Path $vendor 'nuget.exe') pack $specPath -BasePath $stagedApp -OutputDirectory $work -NoDefaultExcludes
  if ($LASTEXITCODE -ne 0) { throw 'NUGET_PACK_FAILED' }

  # Squirrel's release API performs its normal NuGet-to-release transformation.
  # Calling this API directly avoids Releasify's additional Setup.exe generation.
  $assembly = [Reflection.Assembly]::LoadFrom((Join-Path $vendor 'Squirrel.exe'))
  $releaseType = $assembly.GetType('Squirrel.ReleasePackage', $true)
  $inputPackage = Join-Path $work "formelier.$version.nupkg"
  Write-Host "Bundled Squirrel constructors: $($releaseType.GetConstructors() -join '; ')"
  $constructor = $releaseType.GetConstructor([type[]]@([string]))
  if ($null -ne $constructor) {
    $release = $constructor.Invoke([object[]]@([string]$inputPackage))
  } else {
    $constructor = $releaseType.GetConstructor([type[]]@([string], [bool]))
    if ($null -eq $constructor) { throw 'UNSUPPORTED_SQUIRREL_RELEASE_CONSTRUCTOR' }
    $release = $constructor.Invoke([object[]]@([string]$inputPackage, $false))
  }
  $releasePath = Join-Path $output "formelier-$version-full.nupkg"
  $methods = @($releaseType.GetMethods() | Where-Object { $_.Name -eq 'CreateReleasePackage' })
  Write-Host "Bundled Squirrel release methods: $($methods -join '; ')"
  $method = $methods | Where-Object { $_.GetParameters().Count -ge 2 -and $_.GetParameters()[0].ParameterType -eq [string] -and $_.GetParameters()[1].ParameterType -eq [string] } | Select-Object -First 1
  if ($null -eq $method) { throw 'UNSUPPORTED_SQUIRREL_RELEASE_METHOD' }
  $arguments = [object[]]::new($method.GetParameters().Count)
  # Paths returned by PowerShell cmdlets can retain PSObject wrappers in an
  # object array. Reflection needs actual System.String values, as above when
  # binding the constructor, rather than PowerShell's adapted path objects.
  $arguments[0] = [string]$releasePath
  $arguments[1] = [string]$work
  for ($index = 2; $index -lt $arguments.Length; $index++) {
    $parameter = $method.GetParameters()[$index]
    if (-not $parameter.IsOptional) { throw 'UNSUPPORTED_SQUIRREL_RELEASE_PARAMETER' }
    $arguments[$index] = [Type]::Missing
  }
  $null = $method.Invoke($release, $arguments)
  if (-not (Test-Path -LiteralPath $releasePath)) { throw 'RELEASE_PACKAGE_MISSING' }
  $hash = (Get-FileHash -LiteralPath $releasePath -Algorithm SHA1).Hash.ToLowerInvariant()
  $size = (Get-Item -LiteralPath $releasePath).Length
  [IO.File]::WriteAllText((Join-Path $output 'RELEASES'), "$hash formelier-$version-full.nupkg $size`n", [Text.UTF8Encoding]::new($false))
  if (@(Get-ChildItem -LiteralPath $output -Filter '*.exe').Count -ne 0) { throw 'UNEXPECTED_SETUP_ARTIFACT' }
  Write-Host "Prepared update-only Squirrel package: $releasePath ($size bytes)"
} finally { Remove-Item -LiteralPath $work -Recurse -Force }
