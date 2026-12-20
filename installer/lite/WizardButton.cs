using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

internal sealed class WizardButton : Button {
    public bool Primary;
    bool hover, pressed;
    public WizardButton() {
        FlatStyle = FlatStyle.Flat;
        FlatAppearance.BorderSize = 0;
        DoubleBuffered = true;
    }
    protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hover=true; Invalidate(); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover=false; Invalidate(); }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); pressed=true; Invalidate(); }
    protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); pressed=false; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e) {
        if (SystemInformation.HighContrast) { base.OnPaint(e); return; }
        Color fill = !Enabled ? Color.FromArgb(241,243,245) : Primary
            ? (pressed ? Color.FromArgb(14,65,145) : hover ? Color.FromArgb(24,87,182) : Color.FromArgb(30,103,211))
            : (pressed ? Color.FromArgb(222,231,242) : hover ? Color.FromArgb(239,245,252) : Color.White);
        Color ink = !Enabled ? Color.Gray : Primary ? Color.White : Color.FromArgb(35,47,62);
        int d=Height/2, x=Width-d-2, y=Height-d-2;
        e.Graphics.Clear(Parent == null ? Color.White : Parent.BackColor);
        e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
        using (var shape=new GraphicsPath())
        using (var brush=new SolidBrush(fill))
        using (var border=new Pen(Primary && Enabled ? fill : Color.FromArgb(207,214,224))) {
            shape.AddArc(1,1,d,d,180,90);
            shape.AddArc(x,1,d,d,270,90);
            shape.AddArc(x,y,d,d,0,90);
            shape.AddArc(1,y,d,d,90,90);
            shape.CloseFigure();
            e.Graphics.FillPath(brush,shape);
            e.Graphics.DrawPath(border,shape);
        }
        TextRenderer.DrawText(e.Graphics,Text,Font,ClientRectangle,ink,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics,Rectangle.Inflate(ClientRectangle,-5,-5),ink,fill);
    }
}
