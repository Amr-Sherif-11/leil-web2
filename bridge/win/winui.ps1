# ليل — تحكم في ويندوز عبر UI Automation الرسمي (مفيش أي حقن أو تعطيل حماية)
param(
  [Parameter(Mandatory=$true)][string]$Action,
  [string]$Title = "",
  [string]$Keys = "",
  [string]$Name = ""
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

function Get-Windows {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  $wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
  $out = @()
  foreach ($w in $wins) { $out += [pscustomobject]@{ name = $w.Current.Name; pid = $w.Current.ProcessId } }
  $out | ConvertTo-Json -Compress
}
function Find-Window([string]$t) {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  $wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
  foreach ($w in $wins) { if ($w.Current.Name -like "*$t*") { return $w } }
  return $null
}
switch ($Action) {
  "windows" { Get-Windows }
  "focus" {
    $w = Find-Window $Title
    if (-not $w) { Write-Output '{"ok":false,"error":"no window"}'; exit 2 }
    $w.SetFocus()
    Write-Output ('{"ok":true,"focused":' + ($w.Current.Name | ConvertTo-Json -Compress) + '}')
  }
  "keys" {
    $w = Find-Window $Title
    if (-not $w) { Write-Output '{"ok":false,"error":"no window"}'; exit 2 }
    $w.SetFocus(); Start-Sleep -Milliseconds 200
    [System.Windows.Forms.SendKeys]::SendWait($Keys)
    Write-Output ('{"ok":true,"sent":' + ($Keys | ConvertTo-Json -Compress) + '}')
  }
  "click" {
    $w = Find-Window $Title
    if (-not $w) { Write-Output '{"ok":false,"error":"no window"}'; exit 2 }
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $Name)
    $el = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if (-not $el) { Write-Output '{"ok":false,"error":"no element"}'; exit 2 }
    $p = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $p.Invoke()
    Write-Output ('{"ok":true,"clicked":' + ($Name | ConvertTo-Json -Compress) + '}')
  }
  default { Write-Output '{"ok":false,"error":"unknown action"}'; exit 2 }
}
